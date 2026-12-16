// Popular package names, used to spot look-alikes (typosquats such as "colourama" for "colorama").
// This is a heuristic: a hit says "check this name on the registry", not "this is malware".

export const NPM_POPULAR = new Set(`react react-dom react-is react-dnd react-router react-router-dom react-redux react-query react-select react-table react-native react-scripts react-hook-form react-i18next react-helmet
vue vue-router vuex pinia nuxt next gatsby svelte sveltekit solid-js preact lit alpinejs jquery lodash underscore lodash.get lodash.merge lodash.debounce lodash.clonedeep lodash.isequal lodash.set lodash.uniq lodash.throttle
express koa fastify hapi restify connect body-parser cookie-parser cors helmet morgan multer compression serve-static express-session express-validator express-rate-limit http-proxy http-proxy-middleware
axios node-fetch got superagent request needle undici form-data qs query-string cross-fetch isomorphic-fetch ws socket.io socket.io-client engine.io mqtt
webpack webpack-cli webpack-dev-server webpack-merge rollup vite esbuild parcel gulp grunt browserify babel-loader css-loader style-loader sass-loader file-loader url-loader html-webpack-plugin mini-css-extract-plugin terser terser-webpack-plugin
babel-core babel-eslint babel-jest babel-preset-env babel-preset-react typescript ts-node tsx ts-jest tslib tsup swc ts-loader
eslint eslint-config-airbnb eslint-config-prettier eslint-plugin-react eslint-plugin-import eslint-plugin-jsx-a11y eslint-plugin-prettier prettier stylelint standard xo
jest mocha chai sinon ava tap tape vitest cypress playwright puppeteer puppeteer-core selenium-webdriver webdriverio supertest nock istanbul nyc c8 karma jasmine enzyme
mongoose mongodb mysql mysql2 pg pg-promise sqlite3 better-sqlite3 sequelize knex typeorm prisma drizzle-orm redis ioredis lowdb nedb
dotenv dotenv-expand config convict rc ini yaml js-yaml toml xml2js fast-xml-parser cheerio jsdom htmlparser2 parse5 marked markdown-it highlight.js prismjs
moment moment-timezone dayjs luxon date-fns uuid nanoid shortid cuid chalk colors kleur picocolors ansi-colors cli-color commander yargs minimist meow inquirer prompts ora cli-progress boxen figlet
bcrypt bcryptjs jsonwebtoken passport passport-local passport-jwt crypto-js jose argon2 helmet-csp csurf
glob rimraf mkdirp fs-extra graceful-fs chokidar fsevents globby fast-glob del make-dir tmp tmp-promise temp archiver adm-zip unzipper tar tar-stream decompress yauzl jszip
async bluebird q rxjs immer immutable ramda redux redux-thunk redux-saga redux-toolkit reselect mobx mobx-react zustand recoil jotai xstate
classnames clsx prop-types styled-components emotion tailwindcss postcss autoprefixer sass less stylus bootstrap bulma antd material-ui framer-motion
nodemon concurrently cross-env husky lint-staged pm2 forever dotenv-cli npm-run-all npm-check-updates lerna nx turbo yarn pnpm
debug winston pino bunyan log4js morgan-body loglevel signale
nodemailer sendgrid twilio stripe aws-sdk firebase firebase-admin googleapis openai langchain
sharp jimp canvas gm pdfkit pdf-lib xlsx exceljs csv-parse csv-parser papaparse
d3 three chart.js leaflet echarts highcharts plotly.js
handlebars ejs pug mustache nunjucks hbs
execa cross-spawn shelljs which open opn clipboardy ncp node-gyp node-pre-gyp nan bindings
semver validator joi yup zod ajv ajv-formats formik
graphql apollo-server apollo-client type-graphql graphql-tag graphql-tools
electron electron-builder electron-store
inherits safe-buffer ms mime mime-types iconv-lite bytes depd statuses on-finished etag fresh content-type cookie cookie-signature escape-html
readable-stream through2 event-stream split2 pump duplexify
core-js regenerator-runtime object-assign deep-equal fast-deep-equal deepmerge lodash-es is-plain-object
swagger-ui-express swagger-jsdoc commander-completion zx dotenv-flow
@types/node`.split(/\s+/).filter(Boolean));

export const PYPI_POPULAR = new Set(`requests urllib3 numpy pandas scipy matplotlib seaborn scikit-learn tensorflow torch torchvision torchaudio keras flask django fastapi uvicorn gunicorn starlette pydantic sqlalchemy alembic
psycopg2 psycopg2-binary pymysql mysqlclient redis celery boto3 botocore awscli pytest pytest-cov pytest-asyncio tox black flake8 pylint mypy isort setuptools wheel pip virtualenv six click jinja2 markupsafe werkzeug itsdangerous
pyyaml toml tomli python-dotenv beautifulsoup4 bs4 lxml selenium scrapy httpx aiohttp websockets pillow opencv-python opencv-python-headless pyjwt cryptography pycryptodome bcrypt passlib paramiko fabric ansible docker kubernetes
openai anthropic langchain transformers huggingface-hub tqdm rich colorama tabulate python-dateutil pytz tzdata certifi idna charset-normalizer chardet packaging attrs typing-extensions pyparsing regex jsonschema simplejson ujson orjson
msgpack protobuf grpcio networkx sympy statsmodels xgboost lightgbm nltk spacy gensim plotly dash streamlit gradio jupyter notebook ipython ipykernel pyinstaller cython numba pyarrow polars dask h5py pymongo motor elasticsearch
kafka-python pika pexpect psutil watchdog schedule apscheduler faker factory-boy hypothesis mock responses moto freezegun coverage sphinx mkdocs pre-commit poetry pipenv twine flit hatch pdm uv ruff pyflakes bandit pip-tools
pyserial pygame pyqt5 pyside6 tkinter-tooltip pywin32 pyautogui pynput pyperclip keyboard mouse xlrd openpyxl xlsxwriter python-docx pypdf pypdf2 reportlab pytesseract easyocr
flask-cors flask-sqlalchemy flask-login flask-wtf flask-restful flask-migrate django-rest-framework djangorestframework django-cors-headers gunicorn waitress hypercorn daphne
google-api-python-client google-auth google-cloud-storage firebase-admin stripe twilio sendgrid slack-sdk discord-py python-telegram-bot tweepy praw`.split(/\s+/).filter(Boolean));

const norm = (s: string) => s.toLowerCase().replace(/[-_.]+/g, "-");
const squash = (s: string) => s.toLowerCase().replace(/[-_.]/g, "");

/** Optimal-string-alignment distance (insert, delete, substitute, swap neighbours), stopping early above `max`. */
export function distance(a: string, b: string, max = 2): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/** The popular package `name` looks like but isn't, or null. */
export function lookalikeOf(name: string, popular: Set<string>, pypi = false): string | null {
  const n = pypi ? norm(name) : name.toLowerCase();
  if (n.startsWith("@") || n.length < 4) return null;
  const known = pypi ? new Set([...popular].map(norm)) : popular;
  if (known.has(n)) return null;
  const sq = squash(n);
  for (const p of known) {
    if (p === n) continue;
    if (squash(p) === sq) return p; // same letters, different separators: reactdom vs react-dom
    const shorter = Math.min(n.length, p.length);
    if (shorter >= 5 && distance(n, p, 1) === 1) return p;
  }
  return null;
}
