(() => {
  const { createApp } = Vue;

  createApp({
    data() {
      return {
        username: "",
        password: "",
        showPassword: false,
        loading: false,
        error: "",
      };
    },

    methods: {
      async onSubmit() {
        this.error = "";

        if (!this.username || this.username.length < 3) {
          this.error = "Логин должен быть не короче 3 символов.";
          return;
        }
        if (!this.password || this.password.length < 6) {
          this.error = "Пароль должен быть не короче 6 символов.";
          return;
        }

        this.loading = true;

        try {
          const res = await fetch("/api/auth/login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              username: this.username,
              password: this.password,
            }),
          });

          if (!res.ok) {
            let msg = "Неверный логин или пароль.";
            try {
              const data = await res.json();
              if (data && (data.detail || data.message)) msg = data.detail || data.message;
            } catch (_) {}
            throw new Error(msg);
          }

          const data = await res.json();
          if (!data || !data.access_token) {
            throw new Error("Сервер не вернул токен. Проверь /api/auth/login.");
          }

          localStorage.setItem("access_token", data.access_token);
          window.location.href = "../cabinet/index.html";
        } catch (e) {
          this.error = e?.message || "Ошибка входа. Попробуйте ещё раз.";
        } finally {
          this.loading = false;
        }
      },
    },
  }).mount("#app");
})();
