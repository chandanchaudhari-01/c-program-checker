# C Program Checker

A responsive, beginner-friendly programming lab. The static frontend is designed for GitHub Pages. Students can describe a beginner task, choose a language, edit generated code, upload an image or PDF for OCR extraction, and see Dev-C++-style results and plain-language compiler help.

## Important: compiler mode

The app includes Clang compiled to WebAssembly for C and C++. Python uses Pyodide in a browser worker. Those languages compile/run locally; source is not sent to a compiler service. C/C++ compiler initialization starts in the background after the page becomes idle. The first load still downloads the compiler assets, so a slow connection can make the first run take longer. Python has its own first-load download. Later runs reuse the ready browser runtime. Other languages can generate/edit code, but need a separately configured runner to execute.

## Features

- Responsive dark editor and console inspired by desktop C IDEs, with C selected by default and C++, Python, Java, PHP, JavaScript, TypeScript, Go, Rust, C#, and Ruby available.
- Offline question-to-code templates for hello-world, even/odd, adding two numbers, factorial, and sum-to-n in the selected language. Requests outside these known patterns are not sent to an AI service.
- Student name is requested outside the console once per tab session, stored in `sessionStorage`, and never printed as part of program output. Closing the tab clears it; the **STUDENT** control lets a student change it.
- Starter code, sample programs, copy/reset, keyboard shortcut (Ctrl/⌘ + Enter), and line/character counts.
- Image OCR with local Tesseract.js processing: images are enlarged and cleaned before recognition, and low-confidence pages get a second recognition pass. Recognized code stays editable and is never run automatically. OCR can still confuse similar characters, so review it before compiling.
- Compiler diagnostic display with beginner-friendly rule explanations. Raw compiler output remains visible.
- Optional institution-controlled backend with input size limits, request rate limiting, origin allowlist, timeouts, security headers, and isolated Piston execution.
- GitHub Pages deployment through Actions; no frontend secret is needed.

## Local preview

Serve this directory using any static file server, for example:

```sh
python -m http.server 8000
```

Then visit `http://localhost:8000`. OCR libraries and fonts load from public CDNs; OCR/PDF extraction needs an internet connection.

## Deploy the frontend to GitHub Pages

1. Create a GitHub repository named `c-program-checker` and push the contents of this folder to its `main` branch.
2. In the repository, open **Settings → Pages** and select **GitHub Actions** as the build and deployment source.
3. The included workflow installs the pinned dependencies, copies the WASM toolchain assets into the build, and publishes the site on every push to `main`.

No build step or GitHub token is required by the frontend. To use a custom domain, configure it in Pages and add the appropriate DNS records.

## Deploy the optional API

Deploy `backend/` to a Node 20+ container host that supports outbound HTTPS. For example:

```sh
cd backend
npm ci
ALLOWED_ORIGINS=https://YOUR-USER.github.io npm start
```

For a project Pages URL, allowlist its exact origin, such as `https://YOUR-USER.github.io`. Set `PORT` if required by your host, `RATE_LIMIT_PER_MINUTE` to tune the per-IP limit (default 12), and `PISTON_URL` to a trusted Piston endpoint. Piston's public API requires authorization; use a self-hosted Piston instance or set `PISTON_API_TOKEN` in the backend host's secret environment settings. Never put that token in the static site. For a production classroom, review the runner's privacy and retention terms.

The current GitHub Pages interface does not connect to this optional API. Do not add credentials to frontend files. To enable remote execution or AI generation, first choose and review the service and its data-retention terms, configure a server-side integration, and explicitly connect it; student questions or source code would then leave the browser.

The browser WASM runner is used for console-style inline input. Images and PDFs are processed locally. The page does not send student questions or source code to the optional API.

### Backend limits and safety notes

- Source is limited to 50 KB, stdin to 4 KB, and backend request rate is limited per IP.
- CORS only returns an allow-origin header for configured origins. CORS is a browser policy, not user authentication; public endpoints can still receive non-browser requests. Add an auth mechanism or classroom gateway before exposing a high-volume service.
- The API applies a 10-second upstream deadline and asks the isolated executor for compile/run time and memory limits. Never replace the isolated executor with a local shell compiler unless you also deploy a hardened per-job sandbox.
- Do not use this for secrets or sensitive student submissions. Configure provider and host retention controls appropriate to your institution.

## OCR notes

The app recognizes English text in up to eight PDF pages and supports images up to 12 MB. It enlarges and cleans images, retries low-confidence pages, and reports a confidence estimate. Clear, straight-on images of printed code work best; handwriting, blur, perspective, and low contrast can still cause mistakes. Always review and edit recognized code before compiling. Scanned PDFs are rendered as images locally; no OCR service key is required.

The first run in a tab asks for the student's name outside the console. It then shows the program's prompts and answers inline, followed by a dashed separator and a Dev-C++-style `Process exited after … seconds with return value …` footer. The title bar uses the entered name in a sample Windows executable path; the name is not added to program output. Each time more input is requested, the browser runner resumes by rerunning the program with the input lines collected so far and appends only the new output. This provides the familiar prompt-and-type flow for typical deterministic console exercises; programs that depend on clocks, random state, or external side effects may behave differently between input requests. The **Download JPG** control saves this same console layout. It is a visual export from this browser compiler, not a screenshot of the Dev-C++ application or an executable path on the student's computer.

## Development checks

```sh
node --check app.js
node --check compiler-worker.js
node --check backend/server.js
npm ci
npm run build
cd backend && npm install && npm start
```

The built site is written to `dist/`. Open `/health` to confirm the optional API process is available.

## License

MIT. See [LICENSE](LICENSE).
