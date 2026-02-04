from __future__ import annotations

import random
import string
from datetime import datetime, timezone
from typing import Optional, Literal, Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select, func
from sqlalchemy.orm import Session, selectinload

from app.api.deps import get_current_user
from app.db.models import (
    Quiz,
    QuizSession,
    SessionParticipant,
    SessionAnswer,
    Participation,
    QuizResult,
    User,
    Question,
)
from app.db.session import get_db

router = APIRouter(prefix="/api/sessions", tags=["sessions"])


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def gen_code(n: int = 5) -> str:
    alphabet = string.ascii_uppercase + string.digits
    return "".join(random.choice(alphabet) for _ in range(n))


def calc_seconds_left(started_at: Optional[datetime], limit: int) -> int:
    if not started_at:
        return limit
    elapsed = int((utcnow() - started_at).total_seconds())
    return max(0, limit - elapsed)


def correct_indexes_for_question(q: Question) -> list[int]:
    return [o.order_index for o in sorted(q.options, key=lambda x: x.order_index) if o.is_correct]


def normalize_selected(selected: list[int]) -> list[int]:
    return sorted({int(x) for x in selected if isinstance(x, int) or str(x).isdigit()})


def is_answer_correct(selection: str, selected: list[int], correct: list[int]) -> bool:
    sel = normalize_selected(selected)
    cor = normalize_selected(correct)
    if selection == "single":
        return len(sel) == 1 and len(cor) == 1 and sel[0] == cor[0]
    return sel == cor


def score_for_answer(scoring_rule: str, ok: bool, seconds_left: int, time_limit: int) -> int:
    if not ok:
        return 0
    if scoring_rule == "fixed":
        return 1000
    ratio = max(0.0, min(1.0, seconds_left / float(time_limit or 1)))
    return int(200 + (800 * ratio))


def compute_leaderboard(db: Session, session_id: int) -> list[dict[str, Any]]:
    rows = db.execute(
        select(SessionAnswer.username, func.coalesce(func.sum(SessionAnswer.score_awarded), 0).label("score"))
        .where(SessionAnswer.session_id == session_id)
        .group_by(SessionAnswer.username)
        .order_by(func.sum(SessionAnswer.score_awarded).desc(), SessionAnswer.username.asc())
    ).all()
    return [{"username": r[0], "score": int(r[1] or 0)} for r in rows]


def persist_quiz_results(db: Session, quiz: Quiz, session: QuizSession) -> None:
    lb = compute_leaderboard(db, session.id)
    payload = {
        "quiz_id": quiz.id,
        "session_code": session.code,
        "scoring_rule": quiz.scoring_rule,
        "leaderboard": lb,
        "finished_at": utcnow().isoformat(),
    }

    existing = db.execute(
        select(QuizResult).where(QuizResult.quiz_id == quiz.id)
    ).scalars().first()

    if existing:
        existing.data = payload
    else:
        db.add(QuizResult(quiz_id=quiz.id, data=payload))

    quiz.status = "finished"
    session.status = "finished"
    session.phase = "finished"
    db.commit()


def ensure_results_if_finished(db: Session, quiz: Quiz, session: QuizSession) -> None:
    """
    Подстраховка:
    если сессия уже finished (или квиз finished), а QuizResult почему-то не создан — создаём.
    Идемпотентно, безопасно.
    """
    if session.status != "finished" and quiz.status != "finished":
        return

    has_result = db.execute(select(QuizResult).where(QuizResult.quiz_id == quiz.id)).scalars().first()
    if has_result:
        if quiz.status != "finished":
            quiz.status = "finished"
            db.commit()
        return

    persist_quiz_results(db, quiz, session)


def advance_phase_if_needed(db: Session, session: QuizSession, quiz: Quiz) -> None:
    if session.status != "running":
        return

    limit = int(quiz.time_per_question or 30)

    if session.phase == "question":
        if calc_seconds_left(session.question_started_at, limit) <= 0:
            session.phase = "reveal"
            session.reveal_started_at = utcnow()
            session.leaderboard_started_at = None
            db.commit()
        return

    if session.phase == "reveal":
        if not session.reveal_started_at:
            session.reveal_started_at = utcnow()
            db.commit()
            return
        if int((utcnow() - session.reveal_started_at).total_seconds()) >= 5:
            session.phase = "leaderboard"
            session.leaderboard_started_at = utcnow()
            db.commit()
        return

    if session.phase == "leaderboard":
        if not session.leaderboard_started_at:
            session.leaderboard_started_at = utcnow()
            db.commit()
            return

        if int((utcnow() - session.leaderboard_started_at).total_seconds()) >= 3:
            nxt = session.current_index + 1
            if nxt >= len(quiz.questions):
                persist_quiz_results(db, quiz, session)
                return

            session.current_index = nxt
            session.phase = "question"
            session.question_started_at = utcnow()
            session.reveal_started_at = None
            session.leaderboard_started_at = None
            db.commit()
        return

class LobbyCreateOut(BaseModel):
    code: str
    session_id: int
    status: str


class SessionOut(BaseModel):
    code: str
    quiz_id: int
    status: str
    host_username: str
    participants: list[str]


class BeginOut(BaseModel):
    status: str
    phase: str


class ActiveSessionOut(BaseModel):
    code: str
    status: str


class StateOptionOut(BaseModel):
    text: str


class StateQuestionOut(BaseModel):
    kind: Literal["text", "image"]
    selection: Literal["single", "multi"]
    prompt: str = ""
    image_data_url: Optional[str] = None
    options: list[StateOptionOut]


class StateOut(BaseModel):
    title: str
    scoring_rule: str
    phase: str
    current_index: int
    total_questions: int
    seconds_left: int
    time_limit: int
    question: Optional[StateQuestionOut] = None
    correct_option_indexes: Optional[list[int]] = None
    leaderboard: list[dict[str, Any]] = Field(default_factory=list)


class AnswerIn(BaseModel):
    question_index: int
    selected: list[int] = Field(default_factory=list)


class NextOut(BaseModel):
    phase: str
    status: str


@router.post("/by-quiz/{quiz_id}/lobby", response_model=LobbyCreateOut)
def create_or_get_lobby(
    quiz_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    quiz = db.get(Quiz, quiz_id)
    if not quiz:
        raise HTTPException(404, "Quiz not found")
    if quiz.owner_id != current_user.id:
        raise HTTPException(403, "Not your quiz")

    existing = db.execute(
        select(QuizSession)
        .where(QuizSession.quiz_id == quiz_id, QuizSession.host_id == current_user.id)
        .where(QuizSession.status.in_(["lobby", "running"]))
        .order_by(QuizSession.created_at.desc())
        .limit(1)
    ).scalars().first()

    if existing:
        if quiz.status != existing.status:
            quiz.status = existing.status
            db.commit()
        return LobbyCreateOut(code=existing.code, session_id=existing.id, status=existing.status)

    for _ in range(20):
        code = gen_code(5)
        conflict = db.execute(select(QuizSession).where(QuizSession.code == code)).scalars().first()
        if not conflict:
            break
    else:
        raise HTTPException(500, "Failed to generate room code")

    session = QuizSession(quiz_id=quiz_id, host_id=current_user.id, code=code, status="lobby")
    db.add(session)

    quiz.status = "lobby"
    db.commit()
    db.refresh(session)

    return LobbyCreateOut(code=session.code, session_id=session.id, status=session.status)


@router.get("/by-quiz/{quiz_id}/active", response_model=ActiveSessionOut)
def get_active_session_by_quiz(
    quiz_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    session = db.execute(
        select(QuizSession)
        .where(QuizSession.quiz_id == quiz_id)
        .where(QuizSession.status.in_(["lobby", "running"]))
        .order_by(QuizSession.created_at.desc())
        .limit(1)
    ).scalars().first()

    if not session:
        raise HTTPException(404, "No active session")

    return ActiveSessionOut(code=session.code, status=session.status)


@router.get("/{code}", response_model=SessionOut)
def get_session(
    code: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    session = db.execute(
        select(QuizSession)
        .where(QuizSession.code == code)
        .options(selectinload(QuizSession.participants))
    ).scalars().first()

    if not session:
        raise HTTPException(404, "Session not found")

    host = db.get(User, session.host_id)
    host_username = host.username if host else "unknown"

    return SessionOut(
        code=session.code,
        quiz_id=session.quiz_id,
        status=session.status,
        host_username=host_username,
        participants=[p.username for p in session.participants],
    )


@router.post("/{code}/join", response_model=SessionOut)
def join_session(
    code: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    session = db.execute(
        select(QuizSession)
        .where(QuizSession.code == code)
        .options(selectinload(QuizSession.participants))
    ).scalars().first()

    if not session:
        raise HTTPException(404, "Session not found")

    if session.status == "finished":
        raise HTTPException(400, "Session finished")

    if current_user.id != session.host_id:
        exists = db.execute(
            select(SessionParticipant)
            .where(SessionParticipant.session_id == session.id, SessionParticipant.user_id == current_user.id)
        ).scalars().first()

        if not exists:
            db.add(SessionParticipant(
                session_id=session.id,
                user_id=current_user.id,
                username=current_user.username,
            ))

        part_exists = db.execute(
            select(Participation)
            .where(Participation.quiz_id == session.quiz_id, Participation.user_id == current_user.id)
        ).scalars().first()

        if not part_exists:
            db.add(Participation(quiz_id=session.quiz_id, user_id=current_user.id))

        db.commit()

    session = db.execute(
        select(QuizSession)
        .where(QuizSession.id == session.id)
        .options(selectinload(QuizSession.participants))
    ).scalars().first()

    host = db.get(User, session.host_id)
    host_username = host.username if host else "unknown"

    return SessionOut(
        code=session.code,
        quiz_id=session.quiz_id,
        status=session.status,
        host_username=host_username,
        participants=[p.username for p in session.participants],
    )


@router.post("/{code}/begin", response_model=BeginOut)
def begin_session(
    code: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    session = db.execute(select(QuizSession).where(QuizSession.code == code)).scalars().first()

    if not session:
        raise HTTPException(404, "Session not found")
    if session.host_id != current_user.id:
        raise HTTPException(403, "Not host")

    if session.status != "lobby":
        return BeginOut(status=session.status, phase=session.phase or "question")

    quiz = db.get(Quiz, session.quiz_id)
    if not quiz:
        raise HTTPException(404, "Quiz not found")

    quiz.status = "running"

    session.status = "running"
    session.phase = "question"
    session.current_index = 0
    session.question_started_at = utcnow()
    session.reveal_started_at = None
    session.leaderboard_started_at = None
    db.commit()

    return BeginOut(status="running", phase="question")


@router.get("/{code}/state", response_model=StateOut)
def session_state(
    code: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    session = db.execute(select(QuizSession).where(QuizSession.code == code)).scalars().first()
    if not session:
        raise HTTPException(404, "Session not found")

    quiz = db.execute(
        select(Quiz)
        .where(Quiz.id == session.quiz_id)
        .options(selectinload(Quiz.questions).selectinload(Question.options))
    ).scalars().first()
    if not quiz:
        raise HTTPException(404, "Quiz not found")

    advance_phase_if_needed(db, session, quiz)

    ensure_results_if_finished(db, quiz, session)

    total = len(quiz.questions)
    idx = max(0, min(session.current_index, max(0, total - 1)))
    limit = int(quiz.time_per_question or 30)
    seconds_left = limit if session.phase != "question" else calc_seconds_left(session.question_started_at, limit)

    question_out = None
    correct_idxs = None

    if session.phase in ["question", "reveal"]:
        q = quiz.questions[idx]
        question_out = StateQuestionOut(
            kind=q.kind,
            selection=q.selection,
            prompt=q.prompt or "",
            image_data_url=q.image_data_url,
            options=[StateOptionOut(text=o.text) for o in sorted(q.options, key=lambda x: x.order_index)],
        )
        cor = correct_indexes_for_question(q)
        is_host = (current_user.id == session.host_id)
        if is_host or session.phase == "reveal":
            correct_idxs = cor

    leaderboard = []
    if session.phase in ["leaderboard", "finished"]:
        leaderboard = compute_leaderboard(db, session.id)

    return StateOut(
        title=quiz.title,
        scoring_rule=quiz.scoring_rule,
        phase=session.phase if session.phase != "lobby" else "question",
        current_index=session.current_index,
        total_questions=total,
        seconds_left=seconds_left,
        time_limit=limit,
        question=question_out,
        correct_option_indexes=correct_idxs,
        leaderboard=leaderboard,
    )


@router.post("/{code}/answer")
def answer(
    code: str,
    payload: AnswerIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    session = db.execute(select(QuizSession).where(QuizSession.code == code)).scalars().first()
    if not session:
        raise HTTPException(404, "Session not found")
    if current_user.id == session.host_id:
        raise HTTPException(400, "Host cannot answer")
    if session.status != "running" or session.phase != "question":
        raise HTTPException(400, "Not accepting answers now")

    quiz = db.execute(
        select(Quiz)
        .where(Quiz.id == session.quiz_id)
        .options(selectinload(Quiz.questions).selectinload(Question.options))
    ).scalars().first()
    if not quiz:
        raise HTTPException(404, "Quiz not found")

    if payload.question_index != session.current_index:
        raise HTTPException(400, "Not current question")

    already = db.execute(
        select(SessionAnswer)
        .where(
            SessionAnswer.session_id == session.id,
            SessionAnswer.user_id == current_user.id,
            SessionAnswer.question_index == payload.question_index,
        )
    ).scalars().first()
    if already:
        raise HTTPException(400, "Already answered")

    q = quiz.questions[payload.question_index]
    cor = correct_indexes_for_question(q)
    sel = normalize_selected(payload.selected)
    ok = is_answer_correct(q.selection, sel, cor)

    limit = int(quiz.time_per_question or 30)
    seconds_left = calc_seconds_left(session.question_started_at, limit)
    awarded = score_for_answer(quiz.scoring_rule, ok, seconds_left, limit)

    db.add(SessionAnswer(
        session_id=session.id,
        user_id=current_user.id,
        username=current_user.username,
        question_index=payload.question_index,
        selected=sel,
        is_correct=ok,
        score_awarded=awarded,
    ))

    part_exists = db.execute(
        select(Participation).where(Participation.quiz_id == quiz.id, Participation.user_id == current_user.id)
    ).scalars().first()
    if not part_exists:
        db.add(Participation(quiz_id=quiz.id, user_id=current_user.id))

    db.commit()
    return {"ok": True, "is_correct": ok, "score_awarded": awarded}


@router.post("/{code}/next", response_model=NextOut)
def next_phase(
    code: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    session = db.execute(select(QuizSession).where(QuizSession.code == code)).scalars().first()
    if not session:
        raise HTTPException(404, "Session not found")
    if current_user.id != session.host_id:
        raise HTTPException(403, "Not host")

    quiz = db.execute(
        select(Quiz)
        .where(Quiz.id == session.quiz_id)
        .options(selectinload(Quiz.questions).selectinload(Question.options))
    ).scalars().first()
    if not quiz:
        raise HTTPException(404, "Quiz not found")

    if session.status != "running":
        ensure_results_if_finished(db, quiz, session)
        return NextOut(phase=session.phase, status=session.status)

    if session.phase == "question":
        raise HTTPException(400, "Wait for timer end")

    if session.phase == "reveal":
        session.phase = "leaderboard"
        session.leaderboard_started_at = utcnow()
        db.commit()
        return NextOut(phase=session.phase, status=session.status)

    if session.phase == "leaderboard":
        nxt = session.current_index + 1
        if nxt >= len(quiz.questions):
            persist_quiz_results(db, quiz, session)
            return NextOut(phase=session.phase, status=session.status)

        session.current_index = nxt
        session.phase = "question"
        session.question_started_at = utcnow()
        session.reveal_started_at = None
        session.leaderboard_started_at = None
        db.commit()
        return NextOut(phase=session.phase, status=session.status)

    return NextOut(phase=session.phase, status=session.status)
