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

The admin console includes platform metrics, student profile and account-status management, a contact-message inbox, curriculum overrides, learning analytics, and registration/announcement settings. Messages submitted through `/contact` are stored in MySQL and visible to signed-in administrators under **Contact messages**; admins can reply using their email app or delete messages. LearnHub does not send an automatic email reply.

## Calculator

The calculator includes a scientific keypad for expressions, powers, roots, logarithms, and trigonometry; a graphing tool for plotting functions of x and estimating x-intercepts; matrix addition, subtraction, multiplication, determinants, and inverses (up to 6 × 6); integer conversion between binary, octal, decimal, and hexadecimal; descriptive statistics and simple probability; exact fraction arithmetic; and scientific-notation conversion.

## LearnHub AI tutor

LearnHub AI V4.0 includes six tutor modes (Concept Tutor, Solver, Quantum Solver, Exam Practice, Quiz Me, and Mnemonics), plus an assignment helper, a curriculum-based study planner, hints before practice answers, progress-based revision suggestions, and saved AI notes. The assignment helper accepts typed questions, lets students select a subject, and requests worked, explanatory answers. The Quantum Solver works through photon energy/frequency/wavelength, de Broglie wavelength, hydrogen energy levels and transitions, and position-momentum uncertainty. The planner and progress tools use the selected subject and the student's saved lesson and quiz data. Saved notes stay in the current browser and are separated by account.

The built-in tutor works without an API key and uses available lesson notes, summaries, objectives, flashcards, quizzes, and supported calculation tools. It is a curriculum-based assistant, not a separately trained generative language model, so open-ended assignment answers may be limited. Gemini and OpenAI-compatible providers can optionally be configured in AI Settings for generative assignment answers; provider requests require internet access and use the API key entered in that browser. The cool neutral gray-and-slate palette applies across the student and admin areas, while retaining the student's dark-mode toggle and clear success/error colors.

Lesson notes retain their curriculum-specific material and include a subject-appropriate study guide with steps for understanding, applying, and checking each topic. Admin curriculum overrides continue to use the notes supplied by the administrator.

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
