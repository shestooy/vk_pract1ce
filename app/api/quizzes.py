from __future__ import annotations

from typing import List, Optional, Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session, selectinload
from sqlalchemy import select

from app.api.deps import get_current_user
from app.db.models import Quiz, Question, Option, User, Participation, QuizResult
from app.db.session import get_db

router = APIRouter(prefix="/api/quizzes", tags=["quizzes"])


class OptionIn(BaseModel):
    text: str = Field(min_length=1, max_length=500)
    is_correct: bool = False

    @field_validator("text")
    @classmethod
    def strip_text(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Option text is required")
        return v


class QuestionIn(BaseModel):
    kind: Literal["text", "image"]
    selection: Literal["single", "multi"]
    prompt: str = Field(default="", max_length=5000)
    image_data_url: Optional[str] = None
    options: List[OptionIn] = Field(min_length=2)

    @field_validator("prompt")
    @classmethod
    def strip_prompt(cls, v: str) -> str:
        return (v or "").strip()

    @field_validator("image_data_url")
    @classmethod
    def normalize_image(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        v = v.strip()
        return v or None


class QuizCreateIn(BaseModel):
    title: str = Field(min_length=3, max_length=200)
    categories: List[str] = Field(default_factory=list)
    time_per_question: int = Field(default=30, ge=5, le=300)
    scoring_rule: Literal["fixed", "time"] = "fixed"
    questions: List[QuestionIn] = Field(min_length=1)

    @field_validator("title")
    @classmethod
    def strip_title(cls, v: str) -> str:
        v = v.strip()
        if len(v) < 3:
            raise ValueError("Title too short")
        return v

    @field_validator("categories")
    @classmethod
    def normalize_categories(cls, v: List[str]) -> List[str]:
        out: list[str] = []
        seen = set()
        for x in v or []:
            x = (x or "").strip()
            if not x:
                continue
            key = x.lower()
            if key in seen:
                continue
            seen.add(key)
            out.append(x)
        return out


class QuizCreateOut(BaseModel):
    id: int
    title: str

    class Config:
        from_attributes = True


class QuizListItemOut(BaseModel):
    id: int
    title: str
    owner_username: str
    status: str
    questions_count: int
    created_at: str

    can_edit: bool
    can_start: bool
    can_view_results: bool


class QuizResultsOut(BaseModel):
    quiz_id: int
    data: dict


def validate_question_logic(q: QuestionIn) -> None:
    has_image = bool(q.image_data_url)

    if q.kind == "image" and not has_image:
        raise HTTPException(status_code=422, detail="Image question requires image_data_url")

    if q.kind == "text" and not q.prompt:
        raise HTTPException(status_code=422, detail="Text question requires prompt")

    if (not q.prompt) and (not has_image):
        raise HTTPException(status_code=422, detail="Question requires prompt or image")

    if len(q.options) < 2:
        raise HTTPException(status_code=422, detail="Question requires at least 2 options")

    correct = sum(1 for o in q.options if o.is_correct)
    if q.selection == "single" and correct != 1:
        raise HTTPException(status_code=422, detail="Single question requires exactly 1 correct option")
    if q.selection == "multi" and correct < 1:
        raise HTTPException(status_code=422, detail="Multi question requires at least 1 correct option")


def quiz_item_for_user(q: Quiz, current_user: User) -> QuizListItemOut:
    is_owner = (q.owner_id == current_user.id)
    is_finished = (q.status == "finished")
    can_start = is_owner and (q.status in ["ready", "lobby", "running"])

    return QuizListItemOut(
        id=q.id,
        title=q.title,
        owner_username=q.owner.username if q.owner else "unknown",
        status=q.status,
        questions_count=len(q.questions),
        created_at=q.created_at.isoformat(),

        can_edit=is_owner and not is_finished,
        can_start=can_start and not is_finished,
        can_view_results=is_finished and (is_owner or any(p.user_id == current_user.id for p in q.participations)),
    )


@router.post("", response_model=QuizCreateOut, status_code=status.HTTP_201_CREATED)
def create_quiz(
    payload: QuizCreateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    for q in payload.questions:
        validate_question_logic(q)

    quiz = Quiz(
        owner_id=current_user.id,
        title=payload.title,
        categories=payload.categories,
        time_per_question=payload.time_per_question,
        scoring_rule=payload.scoring_rule,
        status="ready",
    )

    for qi, q in enumerate(payload.questions):
        question = Question(
            order_index=qi,
            kind=q.kind,
            selection=q.selection,
            prompt=q.prompt or "",
            image_data_url=q.image_data_url,
        )
        for oi, o in enumerate(q.options):
            opt = Option(order_index=oi, text=o.text, is_correct=bool(o.is_correct))
            question.options.append(opt)
        quiz.questions.append(question)

    db.add(quiz)
    db.commit()
    db.refresh(quiz)
    return quiz


@router.get("/mine", response_model=list[QuizListItemOut])
def my_quizzes(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    quizzes = db.execute(
        select(Quiz)
        .where(Quiz.owner_id == current_user.id)
        .options(
            selectinload(Quiz.owner),
            selectinload(Quiz.questions),
            selectinload(Quiz.participations),
        )
        .order_by(Quiz.created_at.desc())
    ).scalars().all()

    return [quiz_item_for_user(q, current_user) for q in quizzes]


@router.get("/participated", response_model=list[QuizListItemOut])
def participated_quizzes(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    quizzes = db.execute(
        select(Quiz)
        .join(Participation, Participation.quiz_id == Quiz.id)
        .where(Participation.user_id == current_user.id)
        .options(
            selectinload(Quiz.owner),
            selectinload(Quiz.questions),
            selectinload(Quiz.participations),
        )
        .order_by(Quiz.created_at.desc())
    ).scalars().all()

    return [quiz_item_for_user(q, current_user) for q in quizzes]


@router.get("/{quiz_id}/results", response_model=QuizResultsOut)
def quiz_results(
    quiz_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    quiz = db.execute(
        select(Quiz)
        .where(Quiz.id == quiz_id)
        .options(selectinload(Quiz.participations), selectinload(Quiz.result))
    ).scalars().first()

    if not quiz:
        raise HTTPException(status_code=404, detail="Quiz not found")

    is_owner = quiz.owner_id == current_user.id
    is_participant = any(p.user_id == current_user.id for p in quiz.participations)

    if not (is_owner or is_participant):
        raise HTTPException(status_code=403, detail="Forbidden")

    if quiz.status != "finished" or not quiz.result:
        raise HTTPException(status_code=404, detail="Results not available")

    return QuizResultsOut(quiz_id=quiz.id, data=quiz.result.data)

class QuizDetailOut(BaseModel):
    id: int
    title: str
    categories: list[str]
    time_per_question: int
    scoring_rule: str
    status: str
    questions: list[QuestionIn]

    class Config:
        from_attributes = True


@router.get("/{quiz_id}", response_model=QuizDetailOut)
def get_quiz(
    quiz_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    quiz = db.execute(
        select(Quiz)
        .where(Quiz.id == quiz_id)
        .options(
            selectinload(Quiz.questions).selectinload(Question.options),
        )
    ).scalars().first()

    if not quiz:
        raise HTTPException(404, "Quiz not found")

    if quiz.owner_id != current_user.id:
        raise HTTPException(403, "Not your quiz")

    return quiz


@router.put("/{quiz_id}", response_model=QuizCreateOut)
def update_quiz(
    quiz_id: int,
    payload: QuizCreateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    quiz = db.get(Quiz, quiz_id)
    if not quiz:
        raise HTTPException(404, "Quiz not found")

    if quiz.owner_id != current_user.id:
        raise HTTPException(403, "Not your quiz")

    for q in payload.questions:
        validate_question_logic(q)

    quiz.title = payload.title
    quiz.categories = payload.categories
    quiz.time_per_question = payload.time_per_question
    quiz.scoring_rule = payload.scoring_rule

    quiz.questions.clear()

    for qi, q in enumerate(payload.questions):
        question = Question(
            order_index=qi,
            kind=q.kind,
            selection=q.selection,
            prompt=q.prompt or "",
            image_data_url=q.image_data_url,
        )
        for oi, o in enumerate(q.options):
            question.options.append(Option(order_index=oi, text=o.text, is_correct=o.is_correct))
        quiz.questions.append(question)

    db.commit()
    db.refresh(quiz)
    return quiz