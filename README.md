# Supermemory for Amp

An unofficial plugin: it is not made or endorsed by Supermemory or Amp.

Gives Amp the automatic memory that Supermemory's Claude Code plugin gives Claude Code, using the v5 API. Both use the same namespace for a repository, so they share its memories.

- **Recall:** each prompt is searched, and new matches are added to it for the agent. The first prompt of a thread also gets the profile. Recall takes about four seconds at most and never blocks a prompt.
- **Save:** each finished turn is uploaded: user and assistant text only, without tool output or thinking. Turns that could not be sent are kept in an owner-only file and sent later.
- **Tools:** `supermemory_search`, `supermemory_save`, `supermemory_forget`.
- **Command:** `Supermemory: Status` checks the connection and shows the namespace.

## Install

Copy the `supermemory/` directory into one of these:

- Your personal plugins, to use it everywhere: `amp clone user-plugins`, add the directory, commit and push. If that repository does not exist yet, create it with `git init`, add `https://ampcode.com/git/@<your-user-id>/-/plugins` as the remote (`amp plugins repositories` prints it), run `amp git-setup`, and push.
- `~/.config/amp/plugins/`, to use it on this machine only.

Then set `SUPERMEMORY_API_KEY`: as a secret in Amp's Secrets & Env Vars for orbs, and in the shell environment for the local CLI.

## Settings

All settings are environment variables.

| Variable | Default | Effect |
| --- | --- | --- |
| `SUPERMEMORY_API_KEY` | none | Required. `SUPERMEMORY_CC_API_KEY` also works. |
| `SUPERMEMORY_REPO_TAG` | none | Uses this namespace for every project. |
| `SUPERMEMORY_RECALL` | `true` | Automatic recall. |
| `SUPERMEMORY_CAPTURE` | `true` | Automatic saving. |
| `SUPERMEMORY_SHOW_RECALL` | `false` | Shows recalled memories in the thread. |
| `SUPERMEMORY_TRUST_REPO_CONFIG` | `false` | Lets `.claude/.supermemory-claude/config.json` choose the namespace, as the Claude Code plugin does. Leave it off if you open repositories you do not trust. |
| `SUPERMEMORY_ISOLATE_WORKTREES` | `false` | Gives each git worktree its own namespace. |

## Privacy

Conversation text goes to Supermemory. Common credential formats are masked first, but no filter catches every secret. Wrap text in `<private>…</private>` to keep it out; the replies to that prompt are then not saved either.

A directory without a git remote gets a namespace based on its path, so the same folder has different memories on another machine unless `SUPERMEMORY_REPO_TAG` is set. A thread without a workspace uses the home directory.

In a shared thread, other people's prompts are saved to your memory, and your memories can reach the agent's replies to them. Set `SUPERMEMORY_CAPTURE=false` and `SUPERMEMORY_RECALL=false` where that matters.

## Develop

`bun install`, then `bun test` and `bunx tsc --noEmit`. Plugin types come from the `@ampcode/plugin` package. The namespace tests compare against the installed Claude Code plugin and are skipped without it.

## License

MIT. See `LICENSE`.
