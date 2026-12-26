// Run after `npx cap add android`: installs the UDP and TCP plugins, permissions, landscape and the icon.
import { readFileSync, writeFileSync, copyFileSync, mkdirSync, rmSync } from 'node:fs';

const main = 'android/app/src/main';
const java = `${main}/java/com/lastfall/game`;
mkdirSync(java, { recursive: true });
for (const f of ['MainActivity.java', 'LanUdpPlugin.java', 'LanServer.kt', 'LanServerPlugin.kt']) copyFileSync(`native/${f}`, `${java}/${f}`);

const manifestPath = `${main}/AndroidManifest.xml`;
let manifest = readFileSync(manifestPath, 'utf8');
const permissions = ['ACCESS_NETWORK_STATE', 'ACCESS_WIFI_STATE', 'CHANGE_WIFI_MULTICAST_STATE', 'ACCESS_LOCAL_NETWORK', 'VIBRATE']
  .filter((p) => !manifest.includes(`android.permission.${p}"`))
  .map((p) => `    <uses-permission android:name="android.permission.${p}" />\n`).join('');
manifest = manifest.replace('</manifest>', `${permissions}</manifest>`);
if (!manifest.includes('screenOrientation')) manifest = manifest.replace('<activity', '<activity\n            android:screenOrientation="sensorLandscape"');
manifest = manifest.replace(/android:icon="[^"]*"/, 'android:icon="@drawable/app_icon"').replace(/android:roundIcon="[^"]*"/, 'android:roundIcon="@drawable/app_icon"');
// Play runs over plain ws:// on the local network.
if (!manifest.includes('usesCleartextTraffic')) manifest = manifest.replace('<application', '<application\n        android:usesCleartextTraffic="true"');
writeFileSync(manifestPath, manifest);

mkdirSync(`${main}/res/drawable`, { recursive: true });
rmSync(`${main}/res/drawable/app_icon.xml`, { force: true });
writeFileSync(`${main}/res/drawable/app_icon.xml`, `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp" android:height="108dp" android:viewportWidth="108" android:viewportHeight="108">
    <path android:fillColor="#141A24" android:pathData="M0,0h108v108h-108z"/>
    <path android:fillColor="#FF5A1F" android:pathData="M54,22 L88,82 L70,82 L54,52 L38,82 L20,82 Z"/>
    <path android:fillColor="#FFFFFF" android:pathData="M54,62 L64,82 L44,82 Z"/>
</vector>
`);
console.log('Android project configured.');
