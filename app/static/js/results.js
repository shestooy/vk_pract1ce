(() => {
  const { createApp } = Vue;

  function getParam(name) {
    return new URLSearchParams(window.location.search).get(name);
  }

  createApp({
    data() {
      return {
        me: null,
        quizId: null,
        loading: true,
        error: "",
        rows: [],
      };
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

      async loadResults() {
        const t = this.token();
        const r = await fetch(`/api/quizzes/${encodeURIComponent(this.quizId)}/results`, {
          headers: { Authorization: `Bearer ${t}` }
        });

        if (!r.ok) {
          let msg = "Не удалось получить результаты.";
          try {
            const d = await r.json();
            if (d?.detail) msg = d.detail;
          } catch {}
          throw new Error(msg);
        }

        const data = await r.json();
        const payload = data.data || {};

        if (Array.isArray(payload.leaderboard)) {
          this.rows = payload.leaderboard;
          return;
        }
        if (payload && typeof payload === "object") {
          const arr = Object.entries(payload).map(([username, score]) => ({
            username,
            score: Number(score || 0),
          }));
          arr.sort((a, b) => b.score - a.score);
          this.rows = arr;
          return;
        }

        this.rows = [];
      }
    },

    async mounted() {
      const t = this.token();
      if (!t) {
        window.location.href = "../auth/index.html";
        return;
      }

      this.quizId = getParam("quiz_id");
      if (!this.quizId) {
        this.error = "Не передан quiz_id.";
        this.loading = false;
        return;
      }

      try {
        await this.loadMe();
        await this.loadResults();
      } catch (e) {
        this.error = e?.message || "Ошибка.";
      } finally {
        this.loading = false;
      }
    }
  }).mount("#app");
})();
