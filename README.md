# haystack

> Searching for a needle in a haystack.

A one-page recruitment site for finding a partner on a Solana / blockchain
project, built around **my real GitHub activity**.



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
