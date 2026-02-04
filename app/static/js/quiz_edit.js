(() => {
  const { createApp } = Vue;

  function uid() {
    return Math.random().toString(16).slice(2) + Date.now().toString(16);
  }

  function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function getQuizIdFromQuery() {
    const params = new URLSearchParams(window.location.search);
    return params.get("id");
  }

  createApp({
    data() {
      return {
        me: null,
        quiz: {
          id: null,
          title: "",
          categories: [],
          time_per_question: 30,
          scoring_rule: "fixed",
          questions: []
        },

        loading: true,
        saving: false,
        error: "",
        success: "",

        categoryDraft: "",

        questionModal: false,
        editingIndex: null,
        draft: null,
        draftError: "",
      };
    },

    async mounted() {
      await this.loadAll();
    },

    methods: {
      authHeader() {
        const token = localStorage.getItem("access_token");
        if (!token) return null;
        return { Authorization: `Bearer ${token}` };
      },

      async loadAll() {
        const hdr = this.authHeader();
        if (!hdr) {
          window.location.href = "../auth/index.html";
          return;
        }

        const id = getQuizIdFromQuery();
        if (!id) {
          this.error = "Не передан id квиза.";
          this.loading = false;
          return;
        }

        this.loading = true;
        this.error = "";
        this.success = "";

        try {
          const meRes = await fetch("/api/auth/me", { headers: hdr });
          if (meRes.status === 401) {
            localStorage.removeItem("access_token");
            window.location.href = "../auth/index.html";
            return;
          }
          if (!meRes.ok) throw new Error("Не удалось получить пользователя.");
          this.me = await meRes.json();

          const res = await fetch(`/api/quizzes/${encodeURIComponent(id)}`, { headers: hdr });
          if (!res.ok) {
            let msg = "Не удалось загрузить квиз.";
            try {
              const data = await res.json();
              if (data?.detail) msg = data.detail;
            } catch {}
            throw new Error(msg);
          }

          const data = await res.json();
          const questions = (data.questions || []).map(q => ({
            local_id: uid(),
            kind: q.kind,
            selection: q.selection,
            prompt: q.prompt || "",
            image_data_url: q.image_data_url || "",
            options: (q.options || []).map(o => ({
              text: o.text || "",
              is_correct: !!o.is_correct
            }))
          }));

          this.quiz = {
            id: data.id,
            title: data.title || "",
            categories: Array.isArray(data.categories) ? data.categories : [],
            time_per_question: data.time_per_question ?? 30,
            scoring_rule: data.scoring_rule || "fixed",
            questions
          };
        } catch (e) {
          this.error = e?.message || "Ошибка загрузки.";
        } finally {
          this.loading = false;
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

      validateQuiz() {
        const title = (this.quiz.title || "").trim();
        if (title.length < 3) return "Название квиза минимум 3 символа.";
        if (!Number.isFinite(this.quiz.time_per_question) || this.quiz.time_per_question < 5) return "Время на вопрос минимум 5 секунд.";
        if (!this.quiz.questions.length) return "Добавьте хотя бы один вопрос.";
        return "";
      },

      async save() {
        this.error = "";
        this.success = "";

        const verr = this.validateQuiz();
        if (verr) {
          this.error = verr;
          return;
        }

        const hdr = this.authHeader();
        if (!hdr) {
          window.location.href = "../auth/index.html";
          return;
        }

        this.saving = true;
        try {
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

          const res = await fetch(`/api/quizzes/${encodeURIComponent(this.quiz.id)}`, {
            method: "PUT",
            headers: {
              "Content-Type": "application/json",
              ...hdr
            },
            body: JSON.stringify(payload)
          });

          if (!res.ok) {
            let msg = "Не удалось сохранить изменения.";
            try {
              const data = await res.json();
              if (data?.detail) msg = data.detail;
            } catch {}
            throw new Error(msg);
          }

          this.success = "Сохранено.";
          setTimeout(() => {
            window.location.href = "../cabinet/index.html";
          }, 350);
        } catch (e) {
          this.error = e?.message || "Ошибка сохранения.";
        } finally {
          this.saving = false;
        }
      }
    }
  }).mount("#app");
})();
