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
        quizId: "",
        status: "lobby",
        hostUsername: "",
        participants: [],
        error: "",
        starting: false,
        timer: null,
      };
    },

    computed: {
      isHost() {
        const me = (this.me?.username || "").toLowerCase();
        const host = (this.hostUsername || "").toLowerCase();
        return !!me && !!host && me === host;
      },

      statusLabel() {
        if (this.status === "lobby") return "Ожидание";
        if (this.status === "running") return "Идёт квиз";
        if (this.status === "finished") return "Завершён";
        return this.status;
      },

      statusClass() {
        if (this.status === "lobby") return "pill--lobby";
        if (this.status === "running") return "pill--running";
        if (this.status === "finished") return "pill--finished";
        return "";
      }
    },

    async mounted() {
      const token = localStorage.getItem("access_token");
      if (!token) {
        window.location.href = "../auth/index.html";
        return;
      }

      this.code = (getParam("code") || "").trim();
      this.quizId = (getParam("quiz_id") || "").trim();

      if (!this.code) {
        this.error = "Не передан code комнаты.";
        return;
      }

      try {
        const meRes = await fetch("/api/auth/me", {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (meRes.status === 401) {
          localStorage.removeItem("access_token");
          window.location.href = "../auth/index.html";
          return;
        }
        this.me = await meRes.json();
      } catch {}

      await this.pollOnce();
      this.timer = setInterval(this.pollOnce, 2000);
    },

    beforeUnmount() {
      if (this.timer) clearInterval(this.timer);
    },

    methods: {
      async pollOnce() {
        const token = localStorage.getItem("access_token");
        if (!token) return;

        try {
          const res = await fetch(`/api/sessions/${encodeURIComponent(this.code)}`, {
            headers: { Authorization: `Bearer ${token}` }
          });
          if (!res.ok) return;

          const data = await res.json();
          this.status = data.status;
          this.hostUsername = data.host_username || "";
          this.participants = Array.isArray(data.participants) ? data.participants : [];
          const list = Array.isArray(data.participants) ? data.participants : [];
          const host = (this.hostUsername || "").toLowerCase();
          this.participants = host ? list.filter(x => (x || "").toLowerCase() !== host) : list;
        } catch {}
      },

      async begin() {
        this.error = "";
        const token = localStorage.getItem("access_token");
        if (!token) {
          window.location.href = "../auth/index.html";
          return;
        }

        if (!this.isHost) {
          this.error = "Только ведущий может запускать квиз.";
          return;
        }

        this.starting = true;
        try {
          const res = await fetch(`/api/sessions/${encodeURIComponent(this.code)}/begin`, {
            method: "POST",
            headers: { Authorization: `Bearer ${token}` }
          });

          if (!res.ok) {
            let msg = "Не удалось запустить.";
            try {
              const data = await res.json();
              if (data?.detail) msg = data.detail;
            } catch {}
            throw new Error(msg);
          }

          const data = await res.json();
          this.status = data.status;

          window.location.href = `../host/run.html?code=${encodeURIComponent(this.code)}`;
        } catch (e) {
          this.error = e?.message || "Ошибка запуска.";
        } finally {
          this.starting = false;
        }
      }
    }
  }).mount("#app");
})();
