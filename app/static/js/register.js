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
        success: ""
      };
    },

    methods: {
      async onSubmit() {
        this.error = "";
        this.success = "";

        if (this.username.length < 3) {
          this.error = "Логин минимум 3 символа.";
          return;
        }

        if (this.password.length < 6) {
          this.error = "Пароль минимум 6 символов.";
          return;
        }

        this.loading = true;

        try {
          const res = await fetch("/api/auth/register", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              username: this.username,
              password: this.password
            })
          });

          if (!res.ok) {
            let msg = "Ошибка регистрации.";
            try {
              const data = await res.json();
              if (data.detail || data.message) msg = data.detail || data.message;
            } catch {}
            throw new Error(msg);
          }

          this.success = "Регистрация успешна! Перенаправляем на вход...";

          setTimeout(() => {
            window.location.href = "../auth/index.html";
          }, 1500);

        } catch (e) {
          this.error = e.message || "Сервер недоступен.";
        } finally {
          this.loading = false;
        }
      }
    }
  }).mount("#app");
})();
