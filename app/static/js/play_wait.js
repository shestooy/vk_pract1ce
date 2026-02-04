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
        status: "lobby",
        hostUsername: "",
        participants: [],
        error: "",
        hint: "",
        timer: null,
      };
    },

    computed: {
      statusLabel() {
        if (this.status === "lobby") return "Ожидание";
        if (this.status === "running") return "Квиз начался";
        if (this.status === "finished") return "Квиз завершён";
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

      try {
        const joinRes = await fetch(`/api/sessions/${encodeURIComponent(this.code)}/join`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` }
        });

        if (!joinRes.ok) {
          let msg = "Не удалось присоединиться.";
          try {
            const d = await joinRes.json();
            if (d?.detail) msg = d.detail;
          } catch {}
          throw new Error(msg);
        }
      } catch (e) {
        this.error = e?.message || "Ошибка присоединения.";
        return;
      }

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
          const list = Array.isArray(data.participants) ? data.participants : [];
          const host = (this.hostUsername || "").toLowerCase();
          this.participants = host ? list.filter(x => (x || "").toLowerCase() !== host) : list;

          if (this.status === "lobby") {
            this.hint = "Ждём, пока ведущий запустит квиз…";
          } else if (this.status === "running") {
            this.hint = "Квиз начался. Следующий шаг — экран вопросов участника.";
            window.location.href = `../play/run.html?code=${encodeURIComponent(this.code)}`;
          } else {
            this.hint = "";
          }
        } catch {}
      }
    }
  }).mount("#app");
})();
