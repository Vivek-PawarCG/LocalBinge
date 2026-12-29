const fs = require('fs');
const path = require('path');
const { withAndroidManifest, withDangerousMod } = require('expo/config-plugins');

const FILE_PROVIDER_PATHS_XML = `<?xml version="1.0" encoding="utf-8"?>
<paths xmlns:android="http://schemas.android.com/apk/res/android">
  <cache-path name="cache" path="." />
  <files-path name="files" path="." />
</paths>
`;

module.exports = function withApkInstaller(config) {
  config = withAndroidManifest(config, (mod) => {
    const manifest = mod.modResults.manifest;

    if (!manifest['uses-permission']) {
      manifest['uses-permission'] = [];
    }
    const permName = 'android.permission.REQUEST_INSTALL_PACKAGES';
    const hasPerm = manifest['uses-permission'].some(
      (p) => p.$ && p.$['android:name'] === permName
    );
    if (!hasPerm) {
      manifest['uses-permission'].push({ $: { 'android:name': permName } });
    }

    const app = manifest.application?.[0];
    if (app) {
      if (!app.provider) app.provider = [];
      const authority = '${applicationId}.fileprovider';
      const hasProvider = app.provider.some(
        (p) => p.$ && p.$['android:authorities'] === authority
      );
      if (!hasProvider) {
        app.provider.push({
          $: {
            'android:name': 'androidx.core.content.FileProvider',
            'android:authorities': authority,
            'android:exported': 'false',
            'android:grantUriPermissions': 'true',
          },
          'meta-data': [
            {
              $: {
                'android:name': 'android.support.FILE_PROVIDER_PATHS',
                'android:resource': '@xml/file_provider_paths',
              },
            },
          ],
        });
      }
    }

    return mod;
  });

  config = withDangerousMod(config, [
    'android',
    async (mod) => {
      const xmlDir = path.join(
        mod.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'res',
        'xml'
      );
      fs.mkdirSync(xmlDir, { recursive: true });
      fs.writeFileSync(path.join(xmlDir, 'file_provider_paths.xml'), FILE_PROVIDER_PATHS_XML, 'utf8');
      return mod;
    },
  ]);

  return config;
};
