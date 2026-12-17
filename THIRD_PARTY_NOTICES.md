# Third-party notices

CoDataForge is licensed under the MIT License in the repository root `LICENSE`. The derived DataForge frontend retains its original MIT license and `Copyright (c) 2025 natekali` notice in `frontend/LICENSE`. These notices apply to their respective codebases.

## Frontend dependency snapshot

The following list was produced from the frozen frontend lockfile using pnpm 9.15.1 in a temporary copy and `license-checker` 25.0.1. Package versions and SPDX identifiers are recorded as resolved in this snapshot. The private app package itself is `UNLICENSED` metadata and is not a third-party dependency.

- @fontsource/ibm-plex-mono@5.2.7: OFL-1.1
- @fontsource/ibm-plex-sans@5.2.8: OFL-1.1
- @huggingface/hub@2.13.1: MIT
- @radix-ui/react-checkbox@1.3.4: MIT
- @radix-ui/react-dialog@1.1.16: MIT
- @radix-ui/react-dropdown-menu@2.1.17: MIT
- @radix-ui/react-popover@1.1.16: MIT
- @radix-ui/react-progress@1.1.9: MIT
- @radix-ui/react-scroll-area@1.2.11: MIT
- @radix-ui/react-select@2.3.0: MIT
- @radix-ui/react-slider@1.4.0: MIT
- @radix-ui/react-switch@1.3.0: MIT
- @radix-ui/react-tabs@1.1.14: MIT
- @radix-ui/react-tooltip@1.2.9: MIT
- @tailwindcss/vite@4.3.0: MIT
- @tanstack/react-query@5.101.0: MIT
- @tanstack/react-table@8.21.3: MIT
- @tanstack/react-virtual@3.14.2: MIT
- @types/node@25.9.2: MIT
- @types/papaparse@5.5.2: MIT
- @types/react-dom@19.2.3: MIT
- @types/react@19.2.17: MIT
- @vitejs/plugin-react@6.0.2: MIT
- class-variance-authority@0.7.1: Apache-2.0
- clsx@2.1.1: MIT
- cmdk@1.1.1: MIT
- comlink@4.4.2: Apache-2.0
- dexie-react-hooks@4.4.0: Apache-2.0
- dexie@4.4.3: Apache-2.0
- fflate@0.8.3: MIT
- gpt-tokenizer@3.4.0: MIT
- hyparquet-compressors@1.1.1: MIT
- hyparquet@1.26.0: MIT
- lucide-react@1.17.0: ISC
- mammoth@1.12.0: BSD-2-Clause
- papaparse@5.5.3: MIT
- react-dom@19.2.7: MIT
- react-router-dom@7.17.0: MIT
- react@19.2.7: MIT
- sonner@2.0.7: MIT
- tailwind-merge@3.6.0: MIT
- tailwindcss@4.3.0: MIT
- typescript@6.0.3: Apache-2.0
- unpdf@1.6.2: MIT
- vite@8.0.16: MIT
- vitest@4.1.8: MIT
- xlsx@0.20.3: Apache-2.0
- yaml@2.9.0: ISC
- zustand@5.0.14: MIT

The package-specific license texts for every frontend dependency in this snapshot that is not identified as MIT-only are included in `LICENSES/`. This retains the package copyright notices and full license wording from the resolved package archives. The IBM Plex Sans and IBM Plex Mono packages use OFL-1.1, with the IBM copyright and reserved font name in `frontend/IBM-Plex-OFL-1.1.txt`.

## Python dependency snapshot

The backend `requirements.txt` contains version ranges rather than a lockfile. The following scanner ran in a temporary Python 3.13 virtual environment, so these are the versions resolved on 2026-12-17 and can change on later installations. Scanner: `pip-licenses` 6.0.2.

- Mako 1.4.3: MIT
- MarkupSafe 3.0.4: BSD-3-Clause
- PyYAML 6.0.5: MIT; MIT License
- SQLAlchemy 2.1.10: MIT
- alembic 1.20.1: MIT
- annotated-doc 0.0.7: MIT
- annotated-types 0.8.0: MIT
- anyio 4.16.0: MIT
- argon2-cffi 25.1.0: MIT
- argon2-cffi-bindings 26.2.0: MIT
- cffi 2.1.1: MIT-0
- click 8.5.1: BSD-3-Clause
- fastapi 0.168.2: MIT
- h11 0.16.0: MIT; MIT License
- httptools 0.9.0: MIT
- idna 3.22: BSD-3-Clause
- opentelemetry-api 1.46.2: Apache-2.0
- pip 25.3: MIT
- pip-licenses 6.0.2: MIT
- prettytable 3.19.0: BSD-3-Clause
- psycopg 3.3.10: LGPL-3.0-only
- psycopg-binary 3.3.10: LGPL-3.0-only
- pwdlib 0.4.2: MIT License
- pycparser 3.12: BSD-3-Clause
- pydantic 2.14.4: MIT
- pydantic-settings 2.16.4: MIT
- pydantic_core 2.50.5: MIT
- python-dotenv 1.2.4: BSD-3-Clause
- python-multipart 0.0.36: Apache-2.0
- starlette 1.10.0: BSD-3-Clause
- typing-inspection 0.4.5: MIT
- typing_extensions 4.16.0: PSF-2.0
- tzdata 2026.6: Apache-2.0
- uvicorn 0.58.0: BSD-3-Clause
- watchfiles 1.3.0: MIT; MIT License
- wcwidth 0.9.6: MIT License
- websockets 17.4: BSD-3-Clause

The package-specific license texts for every Python dependency in this snapshot that is not identified as MIT-only are included in `LICENSES/`. This includes `psycopg` and `psycopg-binary` under LGPL-3.0-only, `cffi` under MIT-0, packages under BSD-3-Clause and Apache-2.0, and `typing_extensions` under PSF-2.0. Review the packaged psycopg binary distribution and its LGPL obligations before redistribution.

## Container images

The Docker base images are Node 22 Alpine, NGINX 1.27 Alpine, and Python 3.12 slim. Docker was unavailable during this review, so image layers and OS package notices have not been inventoried. This document is not a complete image license bill of materials.
