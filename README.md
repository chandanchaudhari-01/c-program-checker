# C Program Checker

A responsive, beginner-friendly programming lab. The static frontend is designed for GitHub Pages. Students can describe a beginner task, choose a language, edit generated code, upload an image or PDF for OCR extraction, and see Dev-C++-style results and plain-language compiler help.

## Important: compiler mode

The app includes Clang compiled to WebAssembly for C and C++. Python uses Pyodide in a browser worker. Those languages compile/run locally; source is not sent to a compiler service. The C/C++ runtime starts loading in the background; its first setup downloads about 29 MB and may take a while on slow connections. Setup time is shown separately and is not counted as the program’s run time. Python loads when selected and reuses its runtime for later runs. Other languages can generate/edit code, but need a separately configured runner to execute.

## Features

- Responsive dark editor and console inspired by desktop C IDEs, with C selected by default and C++, Python, Java, PHP, JavaScript, TypeScript, Go, Rust, C#, and Ruby available.
- OpenRouter can create beginner-friendly programs from open-ended questions in any listed language using a free model. Gemini remains available as a server-side alternative. If no provider is configured, common beginner examples are generated locally.
- Student name is requested outside the console once per tab session, stored in `sessionStorage`, and never printed as part of program output. Closing the tab clears it; the **Name** control lets a student change it.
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

Deploy `backend/` to a Node 20+ host that supports outbound HTTPS. For a local PowerShell run, set the key as an environment variable (replace the example value with your key):

```sh
cd backend
npm ci
$env:GEMINI_API_KEY="your-key-from-ai-studio"
$env:ALLOWED_ORIGINS="http://localhost:8000"
npm start
```

For a project Pages URL, allowlist its exact origin, such as `https://YOUR-USER.github.io`. Set `PORT` if required by your host, `RATE_LIMIT_PER_MINUTE` to tune the per-IP limit (default 12), and `PISTON_URL` to a trusted Piston endpoint. Piston's public API requires authorization; use a self-hosted Piston instance or set `PISTON_API_TOKEN` in the backend host's secret environment settings. Never put that token in the static site. For a production classroom, review the runner's privacy and retention terms.

### Connect free AI program generation

#### Deploy the API on Render

This repository includes a Render Blueprint at render.yaml. In Render, create a new Blueprint Instance and connect chandanchaudhari-01/c-program-checker. Render reads the file, selects its Free web service plan, and prompts for the secret OPENROUTER_API_KEY. Enter the key in Render's secret field, not in GitHub or this repository. The Blueprint pins OPENROUTER_MODEL=openrouter/free and allows only the GitHub Pages origin. Deploy, then test the service's /health URL. Render Free services sleep after 15 minutes without traffic and can take about a minute to wake. Review Render's [current free-service limitations](https://render.com/docs/free).

After Render provides a URL such as https://c-program-checker-api.onrender.com, set that URL as the c-checker-api meta tag in index.html, push the change, and wait for GitHub Pages to finish deploying. Until the backend is deployed and connected, AI generation is unavailable on the site; local examples and browser compilation continue to work.

OpenRouter is the default recommendation: it offers free models behind an OpenAI-compatible API, so it works with this existing backend. Free models can have low or changing capacity; OpenRouter documents a limit of 50 requests per day for `:free` models on accounts that have not purchased credits. Limits and model availability can change. See [OpenRouter's current free model list and limits](https://openrouter.ai/collections/free-models).

1. Create an OpenRouter account and API key at [openrouter.ai](https://openrouter.ai/). If the key creation page shows a spending cap or credits, that is not a free AI allowance. Keep the key private.
2. Deploy `backend/` on a Node 20+ service that supports outbound HTTPS. Add `OPENROUTER_API_KEY` in that host's **secret environment settings**. Never place it in the Pages files or frontend source. The default model is `openrouter/free`; an optional `OPENROUTER_MODEL` must be `openrouter/free` or a model ID ending in `:free`. The server rejects paid model IDs.
3. Set `ALLOWED_ORIGINS=https://chandanchaudhari-01.github.io` in the backend host.
4. Put the public backend base URL in the `c-checker-api` meta tag in `index.html`, for example `<meta name="c-checker-api" content="https://YOUR-BACKEND.example.com">`, then build and deploy the Pages site again.

When `OPENROUTER_API_KEY` and `GEMINI_API_KEY` are both set, OpenRouter is selected. If only the Gemini key is set, the Gemini API is used instead; its default model is `gemini-3.5-flash-lite`, configurable through `GEMINI_MODEL`. Keep provider keys in backend host secrets only. Check each provider's current privacy/data settings and free limits before use. Do not include personal details in a question.

The AI endpoint receives only the written task and selected language after the student clicks **Make my program**. It does not receive the student name, editor contents, uploaded images, or program input. Generated code is returned to the browser and stays there. Images and PDFs are processed locally. The code formatter lays out generated C/C++ in a readable multi-line format with the opening brace of `main` on its own line, declarations and statements on separate lines, and four-space indentation.

Until a provider key and backend URL are configured, the page uses its small offline examples. The browser never receives or stores an AI provider key.

### Backend limits and safety notes

- Source is limited to 50 KB, stdin to 4 KB, and backend request rate is limited per IP.
- CORS only returns an allow-origin header for configured origins. CORS is a browser policy, not user authentication; public endpoints can still receive non-browser requests. Add an auth mechanism or classroom gateway before exposing a high-volume service.
- The AI request has a 30-second deadline. The C execution route has a 10-second upstream deadline and asks the isolated executor for compile/run time and memory limits. Never replace the isolated executor with a local shell compiler unless you also deploy a hardened per-job sandbox.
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
npm test
npm run build
cd backend && npm ci && npm start
```

The built site is written to `dist/`. Open `/health` to confirm the optional API process is available.

## License

MIT. See [LICENSE](LICENSE).
