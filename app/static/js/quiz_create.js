(() => {
  const { createApp } = Vue;

  function uid() {
    return Math.random().toString(16).slice(2) + Date.now().toString(16);
  }

  function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  createApp({
    data() {
      return {
        me: null,

        quiz: {
          title: "",
          categories: [],
          time_per_question: 30,
          scoring_rule: "fixed",
          questions: []
        },

        categoryDraft: "",

        questionModal: false,
        editingIndex: null,
        draft: null,
        draftError: "",

        saving: false,
        saveMode: "save",
        error: "",
        success: ""
      };
    },

    async mounted() {
      await this.loadMe();
    },

    methods: {
      authHeader() {
        const token = localStorage.getItem("access_token");
        if (!token) return null;
        return { Authorization: `Bearer ${token}` };
      },

      async loadMe() {
        const hdr = this.authHeader();
        if (!hdr) {
          window.location.href = "../auth/index.html";
          return;
        }

        try {
          const res = await fetch("/api/auth/me", { headers: hdr });
          if (res.status === 401) {
            localStorage.removeItem("access_token");
            window.location.href = "../auth/index.html";
            return;
          }
          if (!res.ok) throw new Error("Не удалось получить пользователя.");
          this.me = await res.json();
        } catch {
          this.me = { username: "unknown" };
        }
      },

      addCategory() {
        const v = (this.categoryDraft || "").trim();
        if (!v) return;

        const exists = this.quiz.categories.some(x => x.toLowerCase() === v.toLowerCase());
        if (!exists) this.quiz.categories.push(v);

        this.categoryDraft = "";
      },

      removeCategory(idx) {
        this.quiz.categories.splice(idx, 1);
      },

      openQuestionModal() {
        this.editingIndex = null;
        this.draftError = "";
        this.draft = {
          local_id: uid(),
          kind: "text",
          selection: "single",
          prompt: "",
          image_data_url: "",
          options: [
            { text: "", is_correct: true },
            { text: "", is_correct: false },
          ]
        };
        this.questionModal = true;
      },

      closeQuestionModal() {
        this.questionModal = false;
        this.draft = null;
        this.draftError = "";
        this.editingIndex = null;
      },

      onKindChange() {
        if (!this.draft) return;
        if (this.draft.kind === "text") {
          this.draft.image_data_url = "";
        }
      },

      async onImagePicked(evt) {
        const file = evt?.target?.files?.[0];
        if (!file) return;

        if (!file.type.startsWith("image/")) {
          this.draftError = "Выберите изображение.";
          return;
        }

        const maxBytes = 1.5 * 1024 * 1024;
        if (file.size > maxBytes) {
          this.draftError = "Слишком большой файл. До 1.5MB.";
          return;
        }

        const reader = new FileReader();
        reader.onload = () => {
          this.draft.image_data_url = String(reader.result || "");
        };
        reader.readAsDataURL(file);
      },

      addOption() {
        if (!this.draft) return;
        this.draft.options.push({ text: "", is_correct: false });
      },

      removeOption(oi) {
        if (!this.draft) return;
        if (this.draft.options.length <= 2) return;
        this.draft.options.splice(oi, 1);
        this.normalizeCorrectFlags();
      },

      toggleCorrect(oi) {
        if (!this.draft) return;

        if (this.draft.selection === "single") {
          this.draft.options.forEach((o, i) => (o.is_correct = i === oi));
        } else {
          this.draft.options[oi].is_correct = !this.draft.options[oi].is_correct;
        }
      },

      normalizeCorrectFlags() {
        if (!this.draft) return;

        if (this.draft.selection === "single") {
          let first = this.draft.options.findIndex(o => o.is_correct);
          if (first === -1) first = 0;
          this.draft.options.forEach((o, i) => (o.is_correct = i === first));
        } else {
          const any = this.draft.options.some(o => o.is_correct);
          if (!any && this.draft.options.length) this.draft.options[0].is_correct = true;
        }
      },

      validateDraft() {
        if (!this.draft) return "Нет данных вопроса.";

        const prompt = (this.draft.prompt || "").trim();
        const hasImage = !!(this.draft.image_data_url || "").trim();

        // нужно хотя бы одно: текст или картинка
        if (!prompt && !hasImage) return "Нужен текст вопроса или изображение.";

        if (this.draft.kind === "image" && !hasImage) return "Для вопроса с изображением нужно выбрать картинку.";

        const filled = this.draft.options.filter(o => (o.text || "").trim().length > 0);
        if (filled.length < 2) return "Минимум 2 варианта ответа.";

        const correctCount = this.draft.options.filter(o => o.is_correct).length;
        if (this.draft.selection === "single" && correctCount !== 1) return "При single должен быть 1 правильный вариант.";
        if (this.draft.selection === "multi" && correctCount < 1) return "Нужно отметить хотя бы 1 правильный вариант.";

        return "";
      },

      applyQuestion() {
        this.draftError = "";
        const err = this.validateDraft();
        if (err) {
          this.draftError = err;
          return;
        }

        const normalized = deepClone(this.draft);

        normalized.prompt = (normalized.prompt || "").trim();
        normalized.image_data_url = (normalized.image_data_url || "").trim();

        normalized.options = normalized.options
          .map(o => ({ text: (o.text || "").trim(), is_correct: !!o.is_correct }))
          .filter(o => o.text.length > 0);

        if (normalized.options.length < 2) {
          this.draftError = "После удаления пустых вариантов осталось меньше 2.";
          return;
        }

        if (normalized.selection === "single") {
          let first = normalized.options.findIndex(o => o.is_correct);
          if (first === -1) first = 0;
          normalized.options.forEach((o, i) => (o.is_correct = i === first));
        } else {
          if (!normalized.options.some(o => o.is_correct)) normalized.options[0].is_correct = true;
        }

        if (this.editingIndex === null) {
          this.quiz.questions.push(normalized);
        } else {
          this.quiz.questions.splice(this.editingIndex, 1, normalized);
        }

        this.closeQuestionModal();
      },

      editQuestion(idx) {
        this.editingIndex = idx;
        this.draftError = "";
        this.draft = deepClone(this.quiz.questions[idx]);
        this.questionModal = true;
      },

      duplicateQuestion(idx) {
        const copy = deepClone(this.quiz.questions[idx]);
        copy.local_id = uid();
        this.quiz.questions.splice(idx + 1, 0, copy);
      },

      deleteQuestion(idx) {
        this.quiz.questions.splice(idx, 1);
      },

      validateQuiz() {
        const title = (this.quiz.title || "").trim();
        if (title.length < 3) return "Название квиза минимум 3 символа.";
        if (!Number.isFinite(this.quiz.time_per_question) || this.quiz.time_per_question < 5) return "Время на вопрос минимум 5 секунд.";
        if (!this.quiz.questions.length) return "Добавьте хотя бы один вопрос.";
        return "";
      },

      async redirectToLobby() {
          const token = localStorage.getItem("access_token");
          if (!token) {
            window.location.href = "../auth/index.html";
            return;
          }

          const quizId = this.quiz?.id; // важно
          if (!quizId) {
            console.error("redirectToLobby: quizId is empty", this.quiz);
            return;
          }

          try {
            const res = await fetch(`/api/sessions/by-quiz/${encodeURIComponent(quizId)}/active`, {
              headers: { Authorization: `Bearer ${token}` }
            });

            if (res.status === 401) {
              localStorage.removeItem("access_token");
              window.location.href = "../auth/index.html";
              return;
            }

            if (res.ok) {
              const data = await res.json();
              const code = data.code;
              const status = (data.status || "").toLowerCase();

              if (status === "running") {
                window.location.href = `../host/run.html?code=${encodeURIComponent(code)}`;
                return;
              }

              window.location.href = `../host/wait.html?code=${encodeURIComponent(code)}&quiz_id=${encodeURIComponent(quizId)}`;
              return;
            }

            const create = await fetch(`/api/sessions/by-quiz/${encodeURIComponent(quizId)}/lobby`, {
              method: "POST",
              headers: { Authorization: `Bearer ${token}` }
            });

            if (create.status === 401) {
              localStorage.removeItem("access_token");
              window.location.href = "../auth/index.html";
              return;
            }

            if (!create.ok) {
              console.error("create lobby failed", create.status);
              return;
            }

            const data = await create.json();
            window.location.href = `../host/wait.html?code=${encodeURIComponent(data.code)}&quiz_id=${encodeURIComponent(quizId)}`;
          } catch (e) {
            console.error("Ошибка редиректа", e);
          }
      },

      async save(launchAfter) {
        this.error = "";
        this.success = "";
        this.saving = true;

        const verr = this.validateQuiz();
        if (verr) {
          this.error = verr;
          this.saving = false;
          return;
        }

        const tokenHeader = this.authHeader();
        if (!tokenHeader) {
          window.location.href = "../auth/index.html";
          return;
        }

        const payload = {
          title: this.quiz.title.trim(),
          categories: this.quiz.categories,
          time_per_question: this.quiz.time_per_question,
          scoring_rule: this.quiz.scoring_rule,
          questions: this.quiz.questions.map(q => ({
            kind: q.kind,
            selection: q.selection,
            prompt: (q.prompt || "").trim(),
            image_data_url: (q.image_data_url || "").trim() || null,
            options: q.options.map(o => ({ text: o.text, is_correct: !!o.is_correct }))
          }))
        };

        try {
          const res = await fetch("/api/quizzes", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...tokenHeader
            },
            body: JSON.stringify(payload)
          });

          if (!res.ok) {
            let msg = "Не удалось сохранить квиз.";
            try {
              const data = await res.json();
              if (data?.detail) msg = data.detail;
            } catch {}
            throw new Error(msg);
          }

          const data = await res.json();
          this.success = "Квиз сохранён.";
          if (data?.id) this.quiz.id = data.id;
          if (launchAfter) {
              await this.redirectToLobby();
              return;
          }

          setTimeout(() => {
            window.location.href = "../cabinet/index.html";
          }, 400);
        } catch (e) {
          this.error = e?.message || "Ошибка сохранения.";
        } finally {
          this.saving = false;
        }
      }
    }
  }).mount("#app");
})();
