# Стек
## Backend
 * Python 3.12
 * FastAPI (REST API + раздача статики)
 * SQLAlchemy 2.x (ORM)
 * PostgreSQL 16 (БД)
 * JWT авторизация
 * Docker / docker-compose

## Frontend
 * Vanilla HTML/CSS/JS
 * Vue 3 (CDN)

# Структура
```app/
  main.py                 # FastAPI приложение, роутеры, статика
  api/
    auth.py               # регистрация/вход (JWT)
    quizzes.py            # CRUD квизов + списки mine/participated + results
    sessions.py           # лобби/подключение/запуск/состояние/ответы/результаты
  core/
    security.py           # хэширование паролей, jwt и т.п.
  db/
    models.py             # SQLAlchemy модели
    session.py            # подключение к БД
static/
  auth/                   # login/register страницы
  cabinet/                # личный кабинет (список квизов)
  quiz/                   # создание/редактирование квиза
  host/                   # страницы ведущего (лобби/запуск)
  play/                   # страницы игрока
  results/                # страница результатов
  css/ js/ vendor/
docker-compose.yaml
Dockerfile
requirements.txt
```

# Запуск

 * Простой и понятный 
```docker-compose up --build```

 * Сервер живет на 
```http://localhost:8000/```