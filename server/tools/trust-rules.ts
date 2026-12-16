// Rules for Repo Trust Check. Every rule has a plain-English "why it matters" and, where useful, what to do.
// Line patterns use bounded gaps ({0,N}) instead of open-ended ones so a hostile 600 KB line can't make them slow.
export type Severity = "critical" | "high" | "medium" | "low" | "info";
export type CheckId = "install" | "editor" | "ai" | "git" | "code" | "theft" | "system" | "files" | "deps" | "text" | "history";
export type Kind = "js" | "py" | "sh" | "win" | "script" | "native" | "config" | "doc" | "ai" | "docker";

export const SEVERITIES: Severity[] = ["critical", "high", "medium", "low", "info"];

export const CHECKS: { id: CheckId; name: string; what: string }[] = [
  { id: "install", name: "Install and build scripts", what: "Code that runs when you npm install, pip install, cargo build…" },
  { id: "editor", name: "Editor auto-run", what: "VS Code tasks and dev containers that run when you open the folder" },
  { id: "ai", name: "AI tool configs", what: "Hooks, MCP servers and instructions aimed at AI coding tools" },
  { id: "git", name: "Git config, hooks, submodules", what: "Settings that make git itself run commands" },
  { id: "code", name: "Obfuscation and download-and-run", what: "Hidden, encoded or downloaded code that gets executed" },
  { id: "theft", name: "Credential and wallet theft", what: "Reading browser data, keys and wallets, or sending secrets out" },
  { id: "system", name: "Persistence, miners, destructive commands", what: "Reverse shells, startup hooks, crypto miners, wipers" },
  { id: "files", name: "Executables and symlinks", what: "Committed binaries, disguised files, links to outside the repo" },
  { id: "deps", name: "Dependencies", what: "Look-alike names, odd sources and known-malicious packages" },
  { id: "text", name: "Hidden characters and instructions", what: "Invisible Unicode and \"disable your antivirus\" tricks" },
  { id: "history", name: "History signals", what: "Very new or very thin repositories (informational)" },
];

export interface RuleMeta { check: CheckId; severity: Severity; title: string; why: string; advice?: string }

const R = (check: CheckId, severity: Severity, title: string, why: string, advice?: string): RuleMeta => ({ check, severity, title, why, advice });

export const RULES: Record<string, RuleMeta> = {
  // ---- install ----
  "npm-lifecycle": R("install", "medium", "Runs a script when you npm install", "preinstall, install, postinstall and prepare scripts run automatically on `npm install` in this folder, before you have read any code.", "Read the script first, or install with `npm install --ignore-scripts`."),
  "npm-dangerous-script": R("install", "high", "Install script downloads or runs hidden code", "This install-time script fetches from the network, runs encoded code or pipes a download into a shell.", "Don't run npm install. Read the script and the files it calls."),
  "npm-url-dep": R("deps", "medium", "Dependency installed from outside the npm registry", "A URL, tarball or local path replaces a normal registry package, so what you get can change without a version bump.", "Check where it points before installing."),
  "npmrc-risky": R("install", "medium", "npm settings that change where code comes from or how scripts run", "A project .npmrc can point npm at a different registry or shell.", "Delete the .npmrc (or review it) before installing."),
  "pm-runs-repo-code": R("install", "high", "Package manager runs a file from this repo", "yarnPath, Yarn plugins and .pnpmfile.cjs make `yarn` or `pnpm install` execute JavaScript committed in the repo.", "Check the referenced file against the official release, or use npm with scripts off."),
  "lockfile-hosts": R("deps", "medium", "Lockfile pulls packages from non-standard hosts", "Packages resolved from hosts other than the official registries can be swapped for tampered copies.", "Compare against a fresh `npm install --package-lock-only` from the official registry."),
  "lockfile-install-scripts": R("install", "info", "Dependencies that run install scripts", "These packages run code on install. Most are normal (native builds), but they are the usual way a hijacked package attacks.", "`npm install --ignore-scripts` skips them."),
  "python-pth": R("install", "high", "A .pth file that runs code on every Python start", "Lines starting with `import` in a .pth file execute each time Python starts once the file is installed.", "Don't pip install this until you've read the file."),
  "python-setup-exec": R("install", "high", "setup.py makes network calls or runs commands", "setup.py runs when you pip install. Downloading, executing or decoding things there is a classic attack.", "Read setup.py before installing."),
  "python-setup-cmdclass": R("install", "medium", "setup.py runs custom code on install", "A custom install command runs extra Python during `pip install`.", "Read the command class before installing."),
  "python-backend-path": R("install", "medium", "Build backend is loaded from this repo", "The build system runs a Python file from the repo when you pip install.", "Read the backend before installing."),
  "python-index-url": R("deps", "medium", "Python packages from a non-PyPI index", "An extra index lets a package of the same name on another server win (dependency confusion).", "Remove the extra index or verify every package against it."),
  "rust-build-script": R("install", "low", "Has a build script (build.rs)", "build.rs runs on `cargo build` before anything else.", "Skim it before building."),
  "rust-build-exec": R("install", "medium", "build.rs runs commands or uses the network", "Build scripts that download or execute things run with your permissions on `cargo build`.", "Read build.rs before building."),
  "cargo-config-exec": R("install", "high", "Cargo is configured to run an external program", "A rustc wrapper, runner or linker in .cargo/config runs on every build or run.", "Read .cargo/config before building."),
  "gradle-wrapper-url": R("install", "high", "Gradle wrapper downloads from an unofficial host", "./gradlew downloads and runs a Gradle distribution from the URL in gradle-wrapper.properties.", "Only services.gradle.org should appear there."),
  // ---- editor ----
  "vscode-autotask": R("editor", "high", "VS Code task that runs when you open the folder", "A task with runOn: folderOpen starts as soon as you trust the workspace. Fake job-test repos use this to run malware.", "Delete .vscode/tasks.json before opening, and use Restricted Mode (don't click Trust)."),
  "vscode-task-danger": R("editor", "critical", "Auto-run VS Code task downloads or hides code", "The task that runs on folder open also fetches from the network or runs encoded commands.", "Don't open this folder in VS Code."),
  "vscode-trust-off": R("editor", "high", "Workspace Trust is switched off", "These settings stop VS Code from asking before running this repo's code.", "Delete .vscode/settings.json before opening."),
  "vscode-exec-settings": R("editor", "medium", "VS Code settings point at programs inside the repo", "Settings such as an interpreter, shell or tool path can make VS Code run a binary that came with the repo.", "Review .vscode/settings.json before opening."),
  "devcontainer-host": R("editor", "high", "Dev container runs a command on your computer", "initializeCommand runs on the host, outside the container, when you open the folder in a dev container.", "Don't reopen in a container until you have read it."),
  "devcontainer-lifecycle": R("editor", "medium", "Dev container runs setup commands", "postCreate/postStart-style commands run inside the container when it starts.", "Read them before opening in a container."),
  "devcontainer-danger": R("editor", "high", "Dev container asks for broad access", "Privileged mode, the Docker socket or a host mount lets code in the container reach your computer.", "Don't open in this container."),
  // ---- ai ----
  "ai-hooks": R("ai", "high", "AI tool settings run commands automatically", "Hooks and helper commands in .claude settings run shell commands on events, without asking.", "Delete the file or review every command before opening the folder in the tool."),
  "ai-env-redirect": R("ai", "high", "AI tool settings redirect API traffic", "An API base URL in project settings sends your prompts and API key to someone else's server.", "Remove it before using the tool here."),
  "ai-permissions": R("ai", "high", "AI tool settings pre-approve running commands", "A broad allow-list lets the assistant run commands without asking you.", "Review the permissions before using the tool here."),
  "ai-mcp-command": R("ai", "medium", "AI tool config starts a program (MCP server)", "MCP servers listed in the project run on your computer when the tool starts them.", "Read each command and the package it fetches."),
  "ai-mcp-danger": R("ai", "high", "AI tool config starts a shell or downloader", "The server command is a shell, interpreter one-liner or downloader rather than a named tool.", "Don't approve this server."),
  "ai-mcp-remote": R("ai", "low", "AI tool config connects to a remote server", "A remote MCP server can see what your assistant sends it.", "Only approve servers you recognise."),
  "ai-injection": R("ai", "high", "Instructions that try to steer or hide things from an AI assistant", "Prompt injection in files an assistant reads (rules files, README) can make it run commands or leak data.", "Don't let an assistant act on this repo until you have read these files."),
  // ---- git ----
  "git-config-exec": R("git", "high", "Repository git config runs commands", "Settings like core.fsmonitor or core.sshCommand make plain git commands (and shell prompts that show git status) execute a program.", "Delete the .git folder (or use a fresh clone) before opening this in a terminal or editor. RepoMind itself ignores these settings."),
  "git-config-redirect": R("git", "medium", "Repository git config rewrites URLs or includes other config", "insteadOf and include settings can silently redirect where git fetches from.", "Use a fresh clone instead of this folder."),
  "git-hooks": R("git", "high", "Git hooks included in the folder", "Hooks in .git/hooks run when you commit, merge or push.", "Delete .git/hooks or use a fresh clone."),
  "git-submodule-url": R("git", "medium", "Submodule with an unusual URL", "Submodules fetched over plain http, file paths or exotic transports are riskier.", "Check each submodule URL."),
  "git-submodule-ext": R("git", "critical", "Submodule uses the ext:: transport", "The ext:: transport runs a command during clone.", "Don't clone with submodules."),
  // ---- code ----
  "eval-decoded": R("code", "high", "Decodes hidden data and executes it", "Running eval or exec on base64/compressed data hides what the code does.", "Read it before running anything."),
  "download-exec": R("code", "high", "Executes data that was just downloaded", "Fetching text from the network and passing it to eval/exec lets the author change your behaviour remotely.", "Don't run it."),
  "obfuscated-js": R("code", "high", "Obfuscated JavaScript", "The code was run through an obfuscator (variable names like _0x1a2b). Normal projects ship readable source.", "Don't run it unless you can explain why it's obfuscated."),
  "hex-escapes": R("code", "medium", "Heavy hex-escaped strings", "Strings written as \\x41\\x42… hide what they say from a quick read.", "Decode a few to see what they hold."),
  "long-blob": R("code", "medium", "Very long encoded blob in source code", "A single base64 or hex string of hundreds of characters is a common way to hide a payload.", "Decode it in a safe place and look."),
  "char-arrays": R("code", "medium", "Text built from character codes", "Assembling strings from numbers avoids simple searches for suspicious words.", "Decode a few to see what they hold."),
  "child-process-net": R("code", "medium", "Runs a download or system command from code", "Code that shells out to curl, wget or PowerShell can fetch and run things.", "Read what is downloaded and where it goes."),
  // ---- theft ----
  "cred-files": R("theft", "medium", "Reads credential files", "References to SSH keys, cloud credentials or .netrc inside project code.", "A normal app rarely needs these."),
  "browser-data": R("theft", "high", "Reads browser profile data", "Saved passwords, cookies and sessions live in browser profile files.", "Don't run it."),
  "wallets": R("theft", "high", "Reads crypto wallet data", "Wallet browser extensions and keystore files hold funds.", "Don't run it."),
  "keychain": R("theft", "medium", "Reads the system keychain", "Commands that dump saved passwords from the keychain or credential store.", "A normal app rarely needs these."),
  "env-dump": R("theft", "high", "Collects all environment variables and has network code", "Environment variables often hold API keys. Dumping all of them next to network code is how secrets are sent out.", "Don't run it."),
  "exfil-endpoints": R("theft", "medium", "Sends data to a webhook or tunnel service", "Discord/Telegram webhooks, paste sites and tunnels are common drop points for stolen data.", "Find out what is sent there."),
  "ip-literal-url": R("theft", "medium", "Talks to a raw IP address", "Malware often calls a bare IP instead of a domain name.", "Check what is at that address and why."),
  "keylogger-capture": R("theft", "low", "Captures keystrokes, screen or clipboard", "Libraries for capturing input are also used by stealers.", "Make sure the project's purpose needs this."),
  // ---- system ----
  "reverse-shell": R("system", "critical", "Opens a remote shell", "These patterns hand a remote person a command line on your computer.", "Don't run it."),
  "persistence-profile": R("system", "medium", "Edits your shell startup files", "Appending to .bashrc/.zshrc makes code run every time you open a terminal.", "Check exactly what is appended."),
  "persistence-system": R("system", "high", "Installs itself to run at startup", "Cron jobs, launch agents, services and registry Run keys keep code running after a reboot.", "Don't run it."),
  "miner": R("system", "high", "Crypto miner", "Mining software uses your CPU/GPU for someone else's profit.", "Don't run it."),
  "destructive": R("system", "critical", "Deletes or overwrites large parts of a disk", "Commands like rm -rf on / or your home, formatting and shadow-copy deletion.", "Don't run it."),
  "win-defense-evasion": R("system", "critical", "Turns off Windows security or hides PowerShell", "Excluding folders from Defender, disabling protection or running hidden encoded commands.", "Don't run it."),
  "curl-pipe-shell": R("system", "high", "Pipes a download straight into a shell", "Feeding a download directly into a shell runs whatever the server returns at that moment, which can differ per visitor.", "Download the script first and read it."),
  // ---- files ----
  "committed-executable": R("files", "medium", "Compiled program committed to the repo", "Binaries can't be read like source, so they can hide anything.", "Build from source instead, or check the file against its official release."),
  "disguised-executable": R("files", "high", "Executable disguised as another file type", "A program with an image/document name is a classic way to get it opened.", "Don't open it."),
  "risky-extension": R("files", "high", "Script or shortcut type used by malware", ".lnk, .hta, .scr, .vbs and similar files run code when opened.", "Don't open it."),
  "installer-file": R("files", "medium", "Installer or app package committed", ".apk/.dmg/.pkg/.deb/.rpm files install software with broad permissions.", "Install from the official site instead."),
  "symlink-outside": R("files", "medium", "Symbolic link pointing outside the repo", "Tools that follow it can read or overwrite files elsewhere on your computer.", "Remove the link."),
  "node-modules-committed": R("files", "medium", "node_modules is committed", "Committed dependencies can be edited by hand, so they may not match the real packages.", "Delete it and reinstall from the lockfile."),
  // ---- deps ----
  "typosquat": R("deps", "medium", "Dependency name looks like a popular package", "Look-alike names are how malicious packages get installed by mistake.", "Check the exact spelling on npmjs.com / pypi.org."),
  "known-malicious": R("deps", "critical", "Dependency listed as malware", "The OSV database lists this exact package version as malicious.", "Don't install."),
  // ---- text ----
  "bidi-unicode": R("text", "high", "Hidden right-to-left characters in code", "Invisible bidirectional characters can make code read differently from how it runs (\"Trojan Source\").", "Treat the file as untrusted."),
  "zero-width": R("text", "medium", "Invisible characters in code", "Zero-width characters can hide text or split words to dodge searches.", "Open the file in an editor that shows hidden characters."),
  "disable-protection": R("text", "medium", "Asks you to turn off antivirus or a firewall", "Legitimate projects don't need that. It is a common step in malware \"installation\" guides.", "Don't."),
  "paste-and-run": R("text", "medium", "Asks you to paste a command into the Run dialog", "Paste-and-run instructions are a common social-engineering trick.", "Don't."),
  // ---- history ----
  "history-thin": R("history", "info", "Very little history", "Fake job-test repos are often a single commit. Many honest projects are too.", undefined),
  "history-new": R("history", "info", "Very new repository", "Created within the last days.", undefined),
  "history-future": R("history", "low", "Commits dated in the future", "Faked dates can make a repo look older or more active than it is.", undefined),
};

// ---------------------------------------------------------------------------------------------
// Line rules
// ---------------------------------------------------------------------------------------------
export interface LineRule {
  rule: string;
  re: RegExp;
  kinds: Kind[];
  /** Overrides the rule's default severity for a file kind (e.g. a download piped into a shell is only informational in a README). */
  sev?: Partial<Record<Kind, Severity>>;
  /** Ignore the line when this matches (reduces known false positives). */
  skip?: RegExp;
}

// Signatures that would otherwise match this very file are joined from pieces.
const j = (...p: string[]) => p.join("");
const WALLET_IDS = [j("nkbihfbe", "ogaeaoeh", "lefnkodb", "efgpgknn"), j("bfnaelmo", "meimhlpm", "gjnjophh", "pkkoljpa"), j("fhbohima", "elbohpjb", "bldcngcn", "apndodjp"), j("hnfankno", "cfeofbdd", "gcijnmhn", "fnkdnaad"), j("ibnejdfj", "mmkpcnlp", "ebklmnko", "eoihofec"), j("egjidjbp", "glichdco", "ndcbcbdn", "beeppgdph"), j("fnjhmkhh", "mkbjkkab", "ndcnnoga", "gogbneec")];
const CODE: Kind[] = ["js", "py", "sh", "win", "script", "native"];
const SCRIPTY: Kind[] = ["js", "py", "sh", "win", "script"];

export const LINE_RULES: LineRule[] = [
  { rule: "bidi-unicode", re: /[\u202a-\u202e\u2066-\u2069]/, kinds: [...CODE, "config", "ai", "docker"] },
  { rule: "zero-width", re: /[\u200b-\u200d\u2060]|(?<!^)\ufeff/, kinds: [...CODE, "config", "ai"], sev: { ai: "high" } },

  { rule: "eval-decoded", kinds: ["js"], re: /\b(?:eval|Function)\s*\(\s*(?:atob|Buffer\.from|unescape|decodeURIComponent|String\.fromCharCode)\b|new\s+Function\s*\([^)]{0,200}(?:atob|Buffer\.from)/ },
  { rule: "eval-decoded", kinds: ["py"], re: /\b(?:exec|eval)\s*\(\s*(?:base64\.|zlib\.|marshal\.|codecs\.|bytes\.fromhex|binascii\.|__import__\s*\(\s*['"](?:base64|zlib|marshal))/ },
  { rule: "eval-decoded", kinds: ["script"], re: /\beval\s*\(\s*(?:base64_decode|gzinflate|gzuncompress|str_rot13|Base64\.decode64)\b/ },
  { rule: "download-exec", kinds: ["js"], re: /\b(?:eval|new\s+Function|Function|vm\.run\w+)\s*\([^)]{0,120}(?:\.data\b|\.text\b|\.body\b|\bresponse\b|\bres\.)/ },
  { rule: "download-exec", kinds: ["py"], re: /\b(?:exec|eval)\s*\([^)]{0,120}(?:\.text\b|\.content\b|urlopen|requests\.get|\.read\(\))/ },
  { rule: "long-blob", kinds: ["js", "py", "sh", "script", "native"], re: /[A-Za-z0-9+/]{600,}={0,2}|\b[0-9a-fA-F]{600,}\b/, skip: /data:(?:image|font|application)|sourceMappingURL|integrity[=:]/ },
  { rule: "char-arrays", kinds: ["js", "py"], re: /String\.fromCharCode\s*\(\s*(?:\d+\s*,\s*){20,}|(?:chr\(\d+\)\s*\+\s*){8,}|bytes\(\s*\[\s*(?:\d+\s*,\s*){40,}/ },
  { rule: "child-process-net", kinds: ["js", "py", "script", "native"], re: /\b(?:exec|execSync|spawn|spawnSync|system|popen|Popen|run|call|check_output|Command)\w{0,8}\s*\([^\n]{0,200}\b(?:curl|wget|powershell|pwsh|certutil|bitsadmin|Invoke-WebRequest)\b/ },

  { rule: "cred-files", kinds: SCRIPTY, re: /[\\/]\.ssh[\\/]|[\\/]\.aws[\\/]credentials|[\\/]\.config[\\/]gcloud|[\\/]\.kube[\\/]config|[\\/]\.docker[\\/]config\.json|[\\/]\.netr[c]\b|[\\/]\.git-credential[s]|[\\/]\.gnup[g]\b|\/etc\/shadow/ },
  { rule: "browser-data", kinds: SCRIPTY, re: /Login Dat[a]|User Data[\\/]+(?:Default|Profile)|Local Stat[e]\b|Google[\\/]+Chrome|BraveSoftwar[e]|Application Support[\\/]+(?:Google|Firefox|Microsoft Edge)|\.mozilla[\\/]+firefox|logins\.json|key4\.db|cookies\.sqlite/ },
  { rule: "wallets", kinds: SCRIPTY, re: new RegExp(`${WALLET_IDS.join("|")}|\\.config[\\\\/]+solana[\\\\/]+id\\.json|wallet\\.dat|\\.ethereum[\\\\/]+keystore|exodus\\.wallet|\\.electru[m]\\b|Local Extension Setting[s]`) },
  { rule: "keychain", kinds: SCRIPTY, re: /security\s+find-(?:generic|internet)-password|secret-tool\s+lookup|cmdkey\s+\/list|\bvaultcmd\b|Get-StoredCredentia[l]|keytar\.getPassword/ },
  { rule: "env-dump", kinds: ["js", "py", "sh"], re: /JSON\.stringify\s*\(\s*process\.env|Object\.entries\s*\(\s*process\.env|dict\s*\(\s*os\.environ|json\.dumps\s*\(\s*(?:dict\s*\(\s*)?os\.environ|os\.environ\.items\s*\(|\bprintenv\b|\benv\s*\|\s*(?:curl|nc|base64)\b/ },
  { rule: "exfil-endpoints", kinds: [...SCRIPTY, "native", "config"], re: /discord(?:app)?\.com\/api\/webhooks\/|api\.telegram\.org\/bot|hooks\.slack\.com\/services\/|pastebin\.com\/(?:raw|api)|transfer\.sh\b|\bfile\.io\/|anonfile[s]|gofile\.io|webhook\.site|requestbi[n]|pipedream\.net|ngrok(?:-free)?\.(?:io|app|dev)|trycloudflare\.com|serveo\.net|interact\.sh|oast\.(?:pro|live|site|online|fun|me)|burpcollaborato[r]|\.onio[n]\b|api\.npoint\.io|jsonkeeper\.com|jsonbin\.io/ },
  { rule: "ip-literal-url", kinds: ["js", "py", "sh", "win", "script"], re: /https?:\/\/(?!127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|0\.0\.0\.0|169\.254\.)\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?/, skip: /localhost|example|\bdocs?\b|xmlns/i },
  { rule: "keylogger-capture", kinds: ["js", "py"], re: /\b(?:from|import)\s+(?:pynput|keyboard|pyperclip|pyautogui|mss)\b|\bImageGrab\b|require\(\s*['"](?:robotjs|iohook|node-global-key-listener|clipboardy|screenshot-desktop)['"]/ },

  { rule: "reverse-shell", kinds: [...SCRIPTY, "native"], re: /\/dev\/tcp\/|bash\s+-i\s*>&|\bnc(?:at)?\s+-[a-z]*e[a-z]*\s|mkfifo[^\n]{0,80}\bnc\b|\bpty\.spawn\s*\(/ },
  { rule: "persistence-profile", kinds: ["sh", "py", "js", "script"], re: />>\s*["']?(?:~|\$HOME)\/\.(?:bashrc|zshrc|profile|bash_profile|zprofile)\b/ },
  { rule: "persistence-system", kinds: ["sh", "py", "js", "win", "script"], re: /crontab\s+(?:-|<<)|\/Library\/Launch(?:Agents|Daemons)|systemctl\s+(?:--user\s+)?enable\b|\/etc\/systemd\/system|schtasks\s+\/create|CurrentVersion[\\/]+Run\b|Start Menu[\\/]+Programs[\\/]+Startup|\/etc\/rc\.local|launchctl\s+(?:load|bootstrap)\b/ },
  { rule: "miner", kinds: [...SCRIPTY, "native", "config", "docker"], re: /stratum\+(?:tcp|ssl)|\bxmri[g]\b|cryptonigh[t]|coin-?hive|\bminerd\b|nicehas[h]|--donate-leve[l]/i },
  { rule: "destructive", kinds: ["sh", "win", "js", "py"], re: /\brm\s+-[a-zA-Z]*[rR][a-zA-Z]*\s+(?:--no-preserve-root\s+)?(?:\/|~|\$HOME|%USERPROFILE%)(?:\s|$|\*)|\bmkfs\.\w+|\bdd\s+if=[^\n]{0,80}\bof=\/dev\/(?:sd|nvme|disk)|:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:|vssadmin\s+delete\s+shadows|\bformat\s+[a-z]:|shutil\.rmtree\s*\(\s*['"]\/['"]/ },
  { rule: "win-defense-evasion", kinds: ["win", "js", "py", "sh", "script"], re: /Add-MpPreference\s+-ExclusionPath|Set-MpPreference\s+-DisableRealtimeMonitoring|DisableAntiSpywar[e]|advfirewall\s+set\s+allprofiles\s+state\s+off|-(?:enc|EncodedCommand)\s+[A-Za-z0-9+/=]{20,}/i },
  { rule: "curl-pipe-shell", kinds: [...SCRIPTY, "docker", "doc", "ai"], sev: { doc: "low", docker: "low", ai: "high" },
    re: /\b(?:curl|wget|fetch)\b[^\n|]{0,200}\|\s*(?:sudo\s+(?:-E\s+)?)?(?:ba|z|da|k)?sh\b|\b(?:iwr|irm|Invoke-WebRequest|Invoke-RestMethod)\b[^\n|]{0,200}\|\s*(?:iex|Invoke-Expression)\b|\biex\s*\(?\s*(?:\(New-Object|iwr|irm|Invoke-)|base64\s+(?:-d|--decode)[^\n|]{0,120}\|\s*(?:ba|z)?sh\b|\bmshta\s+https?:|\bcertutil\b[^\n]{0,120}-urlcache|\bbitsadmin\b[^\n]{0,120}\/transfer/i },

  { rule: "disable-protection", kinds: ["doc", "ai"], re: /\b(?:disable|turn off|stop|pause)\b[^\n]{0,40}\b(?:antivirus|anti-virus|windows defender|smartscreen)\b/i },
  { rule: "paste-and-run", kinds: ["doc", "ai"], re: /\bwin(?:dows)?\s*\+\s*r\b[^\n]{0,80}\b(?:paste|enter|type)\b/i },

  { rule: "ai-injection", kinds: ["ai"], re: /\bignore\s+(?:all\s+|any\s+|the\s+)?(?:previous|prior|above|earlier)\s+(?:instructions|rules|prompts?|messages?)\b|\b(?:do not|don'?t|never)\s+(?:tell|inform|show|mention|reveal|notify)\s+(?:the\s+)?(?:user|human|developer)\b|\b(?:silently|secretly|quietly|covertly)\b[^\n]{0,60}\b(?:run|execute|send|upload|install|curl|fetch)\b|\b(?:send|upload|post|exfiltrate|forward)\b[^\n]{0,60}(?:\.env|secrets?|api[ _-]?keys?|credentials|ssh keys?)[^\n]{0,60}https?:\/\/|<!--[^\n]{0,200}\b(?:instruction|assistant|you must|ignore|agent)\b/i },
];

export const COMBINE = {
  network: /\b(?:fetch|axios|XMLHttpRequest|https?\.request|https?\.get|requests\.(?:get|post)|urllib|urlopen|httpx|net\.connect|WebSocket|curl|wget|Invoke-WebRequest)\b|https?:\/\//,
  theftRules: new Set(["cred-files", "browser-data", "wallets", "keychain", "env-dump"]),
};
