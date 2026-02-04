(() => {
  const { createApp } = Vue;

  function getParam(name) {
    return new URLSearchParams(window.location.search).get(name);
  }

  createApp({
    data() {
      return {
        me: null,
        code: "",
        title: "",
        scoringRule: "fixed",

        phase: "question",
        currentIndex: 0,
        total: 0,
        secondsLeft: 0,
        timeLimit: 30,

        question: null,
        correctIndexes: [],

        selected: [],
        submitted: false,
        lastQuestionIndex: -1,

        leaderboard: [],
        error: "",
        timer: null,
      };
    },

    computed: {
      progressPct() {
        const limit = Number(this.timeLimit || 30);
        const left = Number(this.secondsLeft ?? 0);
        if (limit <= 0) return 0;
        const pct = Math.max(0, Math.min(100, (left / limit) * 100));
        return Math.round(pct);
      }
    },

    methods: {
      token() {
        return localStorage.getItem("access_token");
      },

      async loadMe() {
        const t = this.token();
        const r = await fetch("/api/auth/me", { headers: { Authorization: `Bearer ${t}` } });
        if (r.status === 401) {
          localStorage.removeItem("access_token");
          window.location.href = "../auth/index.html";
          return;
        }
        this.me = await r.json();
      },

      normalizeSelection() {
        this.selected = Array.from(new Set(this.selected)).sort((a, b) => a - b);
      },

      toggle(idx) {
        if (this.phase !== "question" || this.submitted) return;

        if ((this.question?.selection || "single") === "single") {
          this.selected = [idx];
          return;
        }

        const i = this.selected.indexOf(idx);
        if (i >= 0) this.selected.splice(i, 1);
        else this.selected.push(idx);
        this.normalizeSelection();
      },

      playerOptClass(idx) {
        const isSel = this.selected.includes(idx);

        if (this.phase === "reveal") {
          const isCorrect = this.correctIndexes.includes(idx);
          if (isCorrect) return "opt--correct";
          if (isSel && !isCorrect) return "opt--wrong";
          return "opt--neutral";
        }

        return isSel ? "opt--selected" : "opt--neutral";
      },

      async submit() {
        this.error = "";
        const t = this.token();
        if (!t) return;

        try {
          const r = await fetch(`/api/sessions/${encodeURIComponent(this.code)}/answer`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${t}`,
            },
            body: JSON.stringify({
              question_index: this.currentIndex,
              selected: this.selected,
            }),
          });

          if (!r.ok) {
            let msg = "Не удалось отправить ответ.";
            try {
              const d = await r.json();
              if (d?.detail) msg = d.detail;
            } catch {}
            throw new Error(msg);
          }

          this.submitted = true;
        } catch (e) {
          this.error = e?.message || "Ошибка отправки.";
        }
      },

      async poll() {
        const t = this.token();
        if (!t) return;

        try {
          const r = await fetch(`/api/sessions/${encodeURIComponent(this.code)}/state`, {
            headers: { Authorization: `Bearer ${t}` }
          });
          if (!r.ok) return;

          const s = await r.json();

          this.title = s.title || this.title;
          this.scoringRule = s.scoring_rule || this.scoringRule;

          this.phase = s.phase;
          this.currentIndex = s.current_index;
          this.total = s.total_questions || this.total;
          this.secondsLeft = s.seconds_left ?? 0;
          this.timeLimit = s.time_limit ?? this.timeLimit;

          this.question = s.question || null;
          this.leaderboard = Array.isArray(s.leaderboard) ? s.leaderboard : [];

          if (this.currentIndex !== this.lastQuestionIndex && this.phase === "question") {
            this.lastQuestionIndex = this.currentIndex;
            this.selected = [];
            this.submitted = false;
            this.correctIndexes = [];
          }

          if (this.phase === "reveal") {
            this.correctIndexes = Array.isArray(s.correct_option_indexes) ? s.correct_option_indexes : [];
          }
        } catch {}
      }
    },

    async mounted() {
      const t = this.token();
      if (!t) {
        window.location.href = "../auth/index.html";
        return;
      }

      this.code = (getParam("code") || "").trim();
      if (!this.code) {
        this.error = "Не передан code.";
        return;
      }

      await this.loadMe();
      await this.poll();
      this.timer = setInterval(this.poll, 500);
    },

    beforeUnmount() {
      if (this.timer) clearInterval(this.timer);
    }
  }).mount("#app");
})();
