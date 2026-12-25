/* global __LOCAL_PAPER__ */

export const versions = [
  'prebuilt',
  '1.0.0-rc.9',
  '1.0.0-rc.8',
  '1.0.0-rc.7',
  '1.0.0-rc.6',
  '1.0.0-rc.5',
  '1.0.0-rc.4',
  '1.0.0-rc.3',
  '1.0.0-rc.2',
  '1.0.0-rc.1',
  '0.17.1',
  '0.17.0',
  '0.16.0',
  '0.15.0',
  '0.14.0',
  '0.13.0',
  '0.12.20',
  '0.12.18',
  '0.12.17',
  '0.12.16',
  '0.12.15',
  '0.12.11',
  '0.12.8',
  '0.12.7',
  '0.12.4',
  '0.12.3',
  '0.12.2',
  '0.12.1',
  '0.12.0',
  '0.11.8',
  '0.11.5',
  '0.11.4',
  '0.11.3',
  '0.11.2',
  '0.11.0',
  '0.10.3',
  '0.10.2',
  '0.9.25',
  '0.9.24',
  '0.9.23'
]

// The checkout of Paper.js next to this one, on the dev server only:
const localPaper = __LOCAL_PAPER__

if (localPaper) {
  versions.unshift('local')
}

// The default is the latest release, without pre-releases such as 1.0.0-rc.1:
export const defaultVersion = versions.find(version => /^[\d.]+$/.test(version))

function getPackageUrl(version) {
  return version === 'local'
    ? localPaper
    : version === 'prebuilt'
      ? 'https://cdn.jsdelivr.net/gh/paperjs/paper.js@prebuilt/module'
      : `https://unpkg.com/paper@${version}`
}

export function getScriptUrl(version) {
  return `${getPackageUrl(version)}/dist/paper-full.js`
}

// Returns the url of the entry file of the version's type declarations.
export function getDeclarationsUrl(version) {
  const [major, minor, patch] = version.split('.').map(parseFloat)
  // Paper.js 1.0, 'local' and 'prebuilt' declare their modules:
  return isNaN(major) || major >= 1
    ? `${getPackageUrl(version)}/dist/types/index.d.ts`
    : `${
        getPackageUrl(
          // Versions before 0.12.1 have no declarations, and use its ones:
          minor > 12 || minor === 12 && patch > 0 ? version : '0.12.1'
        )
      }/dist/paper.d.ts`
}
