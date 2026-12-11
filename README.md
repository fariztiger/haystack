# haystack

> Searching for a needle in a haystack.

A one-page recruitment site for finding a partner on a Solana / blockchain
project, built around **my real GitHub activity**.

The centerpiece is an adaptation of the [Spectral line — live laser-inspection
dashboard](https://codepen.io/fariztiger/pen/xbdeXQG) CodePen:

- **the wave** is the inspected repo's real 52-week commit activity, drawn as
  emission peaks (dashed line = the repo's average week);
- **the running laser** walks the belt repo by repo — each part is one of my
  repositories, and its surface scan is the last 40 weeks of commits;
- the repo under the beam at load is `haystack` — **needle found**.

## Structure

```
index.html        hero (recruitment pitch) + dashboard + pitch + signals + contact
style.css         dashboard styles (from the CodePen) + section styles
script.js         inspection-line engine, driven by the GitHub snapshot
data/github.json  GitHub API snapshot: profile, 24 repos, 52-week activity, event feed
```

## Run

```sh
python3 -m http.server 8080   # then open http://localhost:8080
```

The page must be served over HTTP (it fetches `data/github.json`).

## Refresh the GitHub data

```sh
gh api users/fariztiger > .ghdata/profile.json
# per-repo weekly activity: gh api repos/fariztiger/<repo>/stats/commit_activity
```

Contact: [tigerhyip@gmail.com](mailto:tigerhyip@gmail.com) ·
[t.me/fariztiger](https://t.me/fariztiger) ·
[github.com/fariztiger](https://github.com/fariztiger)
