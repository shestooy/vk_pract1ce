(() => {
  const { createApp } = Vue;

  createApp({
    data() {
      return {
        me: null,
        quizzes: [],
        query: "",
        loading: true,
        error: "",

        joinModal: false,
        roomCode: "",
        joinError: "",

        loadingLogout: false,
      };
    },

    computed: {
      filteredQuizzes() {
        const q = this.query.toLowerCase();
        if (!q) return this.quizzes;
        return this.quizzes.filter(x => (x.title || "").toLowerCase().includes(q));
      }
    },

    async mounted() {
      await this.loadMeAndQuizzes();
    },

    methods: {
      isMyQuiz(q) {
        const me = (this.me?.username || "").toLowerCase();
        const owner = (q.owner_username || "").toLowerCase();
        return !!me && !!owner && me === owner;
      },

      authToken() {
        return localStorage.getItem("access_token");
      },

      isFinished(q) {
        return (q.status || "") === "finished";
      },

      itemClass(q) {
        if (q.status === "lobby") return "item--lobby";
        if (!this.isFinished(q)) return "item--soft";
        return "";
      },

      async tryAutoHostByQuiz(q) {
          const token = this.authToken();
          if (!token) {
            window.location.href = "../auth/index.html";
            return;
          }

          try {
            const res = await fetch(`/api/sessions/by-quiz/${encodeURIComponent(q.id)}/active`, {
              headers: { Authorization: `Bearer ${token}` }
            });

            if (res.ok) {
              const data = await res.json();
              const code = data?.code;
              const status = (data?.status || "").toLowerCase();

              if (!code) {
                await this.startQuiz(q);
                return;
              }
              if (status === "running") {
                window.location.href = `../host/run.html?code=${encodeURIComponent(code)}`;
                return;
              }
              window.location.href =
                `../host/wait.html?code=${encodeURIComponent(code)}&quiz_id=${encodeURIComponent(q.id)}`;
              return;
            }
            await this.startQuiz(q);
          } catch {
            await this.startQuiz(q);
          }
      },


      async tryAutoJoinByQuiz(q) {
        const token = this.authToken();
        if (!token) {
          window.location.href = "../auth/index.html";
          return;
        }

        try {
          const res = await fetch(`/api/sessions/by-quiz/${encodeURIComponent(q.id)}/active`, {
            headers: { Authorization: `Bearer ${token}` }
          });

          if (res.ok) {
            const data = await res.json();
            window.location.href = `../play/wait.html?code=${encodeURIComponent(data.code)}`;
            return;
          }

          this.openJoin();
        } catch {
          this.openJoin();
        }
      },

      authorClass(q) {
        const me = (this.me?.username || "").toLowerCase();
        const owner = (q.owner_username || "").toLowerCase();
        return owner && me && owner === me ? "author--me" : "author--other";
      },

      async loadMeAndQuizzes() {
        this.loading = true;
        this.error = "";

        const token = this.authToken();
        if (!token) {
          window.location.href = "../auth/index.html";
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
          if (!meRes.ok) throw new Error("Не удалось получить данные пользователя.");
          this.me = await meRes.json();

          const qRes = await fetch("/api/quizzes/mine", {
            headers: { Authorization: `Bearer ${token}` }
          });

          if (!qRes.ok) throw new Error("Не удалось загрузить квизы.");
          const data = await qRes.json();

          this.quizzes = Array.isArray(data) ? data : [];
          const mineRes = await fetch("/api/quizzes/mine", {
            headers: { Authorization: `Bearer ${token}` }
          });
          if (!mineRes.ok) throw new Error("Не удалось загрузить мои квизы.");
          const mine = await mineRes.json();

          const partRes = await fetch("/api/quizzes/participated", {
            headers: { Authorization: `Bearer ${token}` }
          });
          if (!partRes.ok) throw new Error("Не удалось загрузить квизы участия.");
          const participated = await partRes.json();

          const byId = new Map();
          (Array.isArray(participated) ? participated : []).forEach(q => byId.set(q.id, q));
          (Array.isArray(mine) ? mine : []).forEach(q => byId.set(q.id, q));
          this.quizzes = Array.from(byId.values());
        } catch (e) {
          this.error = e?.message || "Ошибка загрузки кабинета.";
        } finally {
          this.loading = false;
        }
      },

      formatDate(iso) {
        if (!iso) return "—";
        try {
          const d = new Date(iso);
          return new Intl.DateTimeFormat("ru-RU", {
            day: "2-digit",
            month: "2-digit",
            year: "numeric"
          }).format(d);
        } catch {
          return "—";
        }
      },

      openJoin() {
        this.joinError = "";
        this.roomCode = "";
        this.joinModal = true;
      },

      closeJoin() {
        this.joinModal = false;
      },

      async submitJoin() {
          this.joinError = "";
          const code = (this.roomCode || "").trim();

          if (code.length < 3) {
            this.joinError = "Введите код комнаты (минимум 3 символа).";
            return;
          }

          const token = localStorage.getItem("access_token");
          if (!token) {
            window.location.href = "../auth/index.html";
            return;
          }

          try {
            const res = await fetch(`/api/sessions/${encodeURIComponent(code)}/join`, {
              method: "POST",
              headers: { Authorization: `Bearer ${token}` }
            });

            if (res.status === 404) {
              this.joinError = "Комната не найдена или игра уже завершена.";
              return;
            }

            if (!res.ok) {
              this.joinError = "Не удалось подключиться к комнате.";
              return;
            }

            window.location.href = `../play/wait.html?code=${encodeURIComponent(code)}`;

          } catch {
            this.joinError = "Ошибка сети. Попробуйте ещё раз.";
          }
      },

      createNew() {
        window.location.href = "../quiz/create.html";
      },

      openQuiz(q) {
        window.location.href = `../quiz/edit.html?id=${encodeURIComponent(q.id)}`;
      },

      async startQuiz(q) {
        const token = this.authToken();
        if (!token) {
          window.location.href = "../auth/index.html";
          return;
        }

        try {
          const res = await fetch(`/api/sessions/by-quiz/${encodeURIComponent(q.id)}/lobby`, {
            method: "POST",
            headers: { Authorization: `Bearer ${token}` }
          });

          if (!res.ok) {
            let msg = "Не удалось создать лобби.";
            try {
              const data = await res.json();
              if (data?.detail) msg = data.detail;
            } catch {}
            throw new Error(msg);
          }

          const data = await res.json();
          await this.loadMeAndQuizzes();

          // ✅ ведущий идет на host страницу
          window.location.href = `../host/wait.html?code=${encodeURIComponent(data.code)}&quiz_id=${encodeURIComponent(q.id)}`;
        } catch (e) {
          this.error = e?.message || "Ошибка запуска.";
        }
      },

      goLobby(q) {
        if (this.isMyQuiz(q)) {
          this.tryAutoHostByQuiz(q);
          return;
        }

        this.tryAutoJoinByQuiz(q);
      },

      viewResults(q) {
        window.location.href = `../results/index.html?quiz_id=${encodeURIComponent(q.id)}`;
      },

      async logout() {
        this.loadingLogout = true;
        try {
          localStorage.removeItem("access_token");
        } finally {
          window.location.href = "../auth/index.html";
        }
      }
    }
  }).mount("#app");
})();
