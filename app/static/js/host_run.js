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

      hostOptClass(idx) {
        const isCorrect = this.correctIndexes.includes(idx);
        if (isCorrect) return "opt--correct";
        return "opt--neutral";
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
          this.correctIndexes = Array.isArray(s.correct_option_indexes) ? s.correct_option_indexes : [];

          this.leaderboard = Array.isArray(s.leaderboard) ? s.leaderboard : [];
        } catch {}
      },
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
