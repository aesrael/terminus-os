// Files the web app shares with the phone: Leaflet for map cards, and Roboto (the phone's font, Apache 2.0)
// from the Android SDK when it is installed. Both land in public/assets, which is generated.
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const out = "public/assets";
rmSync(`${out}/leaflet`, { recursive: true, force: true });
mkdirSync(`${out}/fonts`, { recursive: true });
cpSync("../android/app/src/main/assets/leaflet", `${out}/leaflet`, { recursive: true });

const sdks = [process.env.ANDROID_SDK_ROOT, process.env.ANDROID_HOME, "/usr/local/share/android-commandlinetools",
  "/opt/homebrew/share/android-commandlinetools", join(homedir(), "Library/Android/sdk")].filter(Boolean);
const fonts = sdks.flatMap((sdk) => {
  const platforms = join(sdk, "platforms");
  return existsSync(platforms) ? readdirSync(platforms).map((p) => join(platforms, p, "data/fonts")) : [];
}).find((dir) => existsSync(join(dir, "Roboto-Regular.ttf")));
if (fonts) for (const f of ["Regular", "Italic", "Medium", "Bold", "BoldItalic"]) cpSync(join(fonts, `Roboto-${f}.ttf`), `${out}/fonts/Roboto-${f}.ttf`);
else console.warn("web assets: no Android SDK fonts found; the browser's sans-serif is used");
