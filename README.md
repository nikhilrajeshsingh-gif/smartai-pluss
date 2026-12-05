# SmartAI Study Studio

## Run from VS Code

Open this project folder and run `npm start` in the integrated terminal, or press **F5** and select **Run SmartAI (website + backend)**. The command starts/reuses the local Node backend and opens the website at http://127.0.0.1:3000/. Keep the backend running while using the site. Do not use **Run Code** on `index.html`; use the SmartAI launch configuration instead.

Create an account from the sign-in screen, then use your email/username and password to sign in. Passwords are saved as scrypt hashes; account study data is stored separately in `data/store.json`.

## Gemini chatbot

Copy `.env.example` to `.env`, then add your Gemini API key to `GEMINI_API_KEY`. Keep the key in `.env`, not in browser JavaScript. Restart the backend after editing `.env`. The chatbot sends recent messages and uploaded study text to Gemini.

