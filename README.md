# LearnHub

LearnHub is served by a Node.js API backed by MySQL. Student accounts and learning progress are stored on the server, and the admin console is available at `/admin`.

## Requirements

- Node.js 20 or newer
- MySQL 8 or a compatible MySQL server

## Configure MySQL

Create a database and an application user. Run these statements in MySQL, replacing the example password with a strong unique value:

```sql
CREATE DATABASE learnhub CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'learnhub_app'@'localhost' IDENTIFIED BY 'replace-with-a-strong-database-password';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES ON learnhub.* TO 'learnhub_app'@'localhost';
FLUSH PRIVILEGES;
```

The server creates its application tables and default settings at startup.

## Start the server

From the project directory in PowerShell:

```powershell
Copy-Item .env.example .env
```

Edit `.env` with the MySQL connection details and set:

- `PUBLIC_ORIGIN` to the exact origin used to open LearnHub, such as `http://localhost:3000`.
- `ADMIN_EMAIL` to the administrator's sign-in email.
- `ADMIN_PASSWORD` to a unique password of at least 14 characters.

Do not commit `.env` or share its secrets. The bootstrap admin password is synchronized from `ADMIN_PASSWORD` at each server start.

Then install dependencies and start LearnHub:

```powershell
npm.cmd install
npm.cmd start
```

Open `http://localhost:3000` for students and `http://localhost:3000/admin` for the administrator console. Do not open the HTML files directly from disk; authentication and data storage require the Node.js server.

The admin console includes platform metrics, student profile and account-status management, curriculum overrides, learning analytics, and registration/announcement settings. Changes to a curriculum override apply to matching student profiles.

## LearnHub AI tutor

LearnHub AI V3.0 includes five tutor modes (Concept Tutor, Solver, Exam Practice, Quiz Me, and Mnemonics), plus a curriculum-based study planner, hints before practice answers, progress-based revision suggestions, and saved AI notes. The planner and progress tools use the selected subject and the student's saved lesson and quiz data. Saved notes stay in the current browser and are separated by account.

The built-in tutor works without an API key and uses available lesson notes, summaries, objectives, flashcards, quizzes, and supported calculation tools. It is a curriculum-based assistant, not a separately trained generative language model, so open-ended answers may be limited. Gemini and OpenAI-compatible providers can optionally be configured in AI Settings for generative chat; provider requests require internet access and use the API key entered in that browser. The refreshed school-friendly blue, green, and sunny-yellow palette retains the dark-mode toggle.

### Start LearnHub on this Windows computer

A user-local MySQL runtime and `.env` have been configured on this computer. From the project folder, run:

```powershell
.\start-local.cmd
```

This starts the local database and LearnHub API, then opens the app. If another server already uses port 3000, LearnHub starts on port 3001 instead. Register a student account on the sign-up screen before signing in. The generated administrator credentials are stored locally in `.env`; keep that file private. The local database listens only on this computer.

## Tests

```powershell
npm.cmd test
```
