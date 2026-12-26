# Publishing a version

Nothing in this repository publishes by itself. A release starts when you push a version tag.

1. Make sure `npm run check` passes and `git status` is clean.
2. Set the version: `npm version 0.1.1` (this also makes the tag `v0.1.1`).
3. Push the branch and the tag: `git push origin main --follow-tags`.
4. The workflow **Release** builds on Windows, tests, checks the contents of the package and creates a **draft** release with the installer, the portable program and `SHA256SUMS.txt`.
5. Open the draft on GitHub, download the installer once, compare its checksum, start it and read the notes. Then press **Publish**.

`scripts/after-dist.mjs` stops the build if the package holds anything except the built app: game files, maps, replays, databases, source maps, personal paths or things that look like credentials. The list of shipped files is in `release/CONTENTS.txt`.

After changing a dependency, run `node scripts/notices.mjs`.

**Signing.** The builds are unsigned. If you get a certificate later, add it to electron-builder through the `CSC_LINK` and `CSC_KEY_PASSWORD` secrets and change the README.
