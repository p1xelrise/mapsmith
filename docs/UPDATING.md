# Updating the live site

The web version at https://p1xelrise.github.io/mapsmith/ rebuilds itself every time
something is pushed to the `main` branch. There is nothing to upload by hand.

## The everyday routine

1. Make the change (or let Claude make it) in your local `mapsmith` folder.
2. Test it locally: `npm run dev`, then open http://localhost:1420/app/
3. Commit and push:

   ```
   git add -A
   git commit -m "Short description of the change"
   git push
   ```

4. Watch it under the repository's **Actions** tab ("Test and deploy"). It runs the
   unit tests and a browser test of the built site, then publishes. A green tick after
   about 5–10 minutes means it's live. Refresh the site (Ctrl+F5 if the old version sticks).

If a test fails (red cross), the site is not updated, so visitors keep the last good
version. Open the failed run: failed checks are listed at the top as annotations. Fix it,
or paste them to Claude.

You can run the quick tests before pushing with `npm test` (about 2 seconds).

For bigger changes, push to a branch first (`git push origin my-branch`): the tests run
on every branch, but only `main` is published.

## Releasing a new version

When a batch of changes is worth announcing:

1. Bump the version in `package.json`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`.
2. Add a section at the top of `CHANGELOG.md`.
3. Commit, push, then tag it:

   ```
   git tag v0.4.0
   git push --tags
   ```

4. On GitHub: **Releases → Draft a new release**, pick the tag, paste the changelog section.

(When the Windows app arrives, pushing the tag will also build the installer and the
portable .exe automatically. That workflow is the next stage.)

## Undoing a bad change

Every push is kept in the history, so nothing is ever lost.

- Undo the last pushed commit: `git revert HEAD` then `git push`.
- Or on GitHub: open **Actions → Test and deploy**, pick an older successful run on main and
  choose **Re-run all jobs** to redeploy it while you fix things.

## One-time setup (already done when the repo was created)

- Repository: https://github.com/p1xelrise/mapsmith (public)
- **Settings → Pages → Build and deployment → Source: GitHub Actions**
- The workflow lives in `.github/workflows/ci.yml`
