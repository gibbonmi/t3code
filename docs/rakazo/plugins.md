# Plugins in T3 Code and Rakazo

A plugin is a bundle of add-ons for an AI helper. It can hold skills (written instructions), MCP servers (connections to apps and tools), hooks (commands that run by themselves at set moments) and scripts.

**A plugin works for whoever you install it for.** Before you install one, ask who will do the work.

- **A coding agent** in a T3 Code thread, such as Claude Code, uses the plugins installed in that agent, on the computer where it runs.
- **A Rakazo bot**, such as Chief, uses the plugins in your Rakazo account.

Nothing is copied between the two. If both need a plugin, install it in both places.

## What each one can use

| Part of a plugin               | Claude Code in a T3 thread | Bot in a Rakazo chat              | Bot in a project task |
| ------------------------------ | -------------------------- | --------------------------------- | --------------------- |
| Skills                         | Yes                        | Yes                               | Yes                   |
| Commands and agent definitions | Yes                        | Turned into skills                | Turned into skills    |
| MCP servers                    | Yes                        | Only ones hosted at a web address | No                    |
| Hooks                          | Yes                        | No                                | No                    |
| Scripts                        | Yes                        | Only if the bot chooses to        | No                    |

Codex and other coding agents support different parts, so check the agent's own docs.

Installing a plugin in Rakazo never runs its scripts. Rakazo saves them as text. In a chat, a bot can read one and decide to run it on [its computer](https://github.com/gibbonmi/rakazo/blob/main/docs/computer.md), under its usual approvals.

Rakazo skips an MCP server that a plugin would start on your own machine. The plugin's skills still install.

## Will a plugin's hook run for Chief?

No. Rakazo skips hooks, and the preview lists what it skipped before you install.

Running Chief on a Claude model through T3 Code does not change the answer. Chief borrows only the model. It gets none of Claude Code's plugins, hooks or MCP servers.

## Where do I sign in so a bot can use an MCP server?

In Rakazo, even if you already signed in through T3 Code. Choose **Connect apps** to open **Integrations**, open the server and choose **Sign in**. Then choose **Use in this bot**. See [Connect apps](https://github.com/gibbonmi/rakazo/blob/main/docs/integrations.md).

For coding agents, add the server in **Settings → Tools** in T3 Code. If the server needs you to sign in, the thread shows **Sign in**. See [MCP servers and skills](../user/tools.md).

## Which copy of a skill is used?

The one that belongs to whoever is doing the work. Claude Code uses its copy and Chief uses the Rakazo copy. Updating or removing one leaves the other alone, so the two can differ.

## Why did it work in a chat but not in a project task?

A project task gives the bot fewer tools. The bot can use skills, ask helpers, read and search the project's files, write files under a plan you approved, and run the project's own named checks. It has no MCP servers, connected apps, terminal, browser or computer.

A skill that only gives instructions works in both. A skill that needs a terminal, a browser or a connected app needs a chat. In pstack for Rakazo, for example, the review skills work in a project task, but `control-cli` and `control-ui` do not.

## Install, check, update or remove

**For a coding agent**

- **Install, update or remove:** use the agent itself. T3 Code has no plugin installer. For Claude Code, see [its plugin guide](https://code.claude.com/docs/en/plugins/install).
- **Apply the change:** run **Restart agent session** from the command palette.
- **Check skills:** type `$` in the [composer](../user/composer.md#commands-and-skills). Claude plugin skills carry the plugin's name, such as `plugin:review`.
- **Check the MCP servers T3 Code adds:** open **Settings → Tools**.

**For a bot**

- **Install:** in **Integrations**, choose **+ → From GitHub**, paste the link and choose **Preview**. Choose **Add** if the plugin has only skills. Otherwise choose **Add skills** for the skills and **Connect** for the servers. Rakazo refuses a plugin if one of its skill names is already taken. See [Build a plugin](https://github.com/gibbonmi/rakazo/blob/main/docs/build-a-plugin.md).
- **Choose where it applies:** your own plugins start out in all your [Spaces](https://github.com/gibbonmi/rakazo/blob/main/docs/spaces.md). Use **Available in** to narrow that.
- **Check skills:** open the account menu and choose [**Skills**](https://github.com/gibbonmi/rakazo/blob/main/docs/skills.md).
- **Check MCP servers:** in **Integrations**, choose **+ → Manage MCP servers**.
- **Update:** remove the plugin in **Integrations** and install it again. An installed plugin never updates by itself.

## Without Rakazo, and from other devices

With Rakazo switched off, T3 Code and its coding agents work as usual.

A coding agent's plugins live on the computer that runs it, not on the phone or browser you connect from. A bot's plugins live in your Rakazo account, whichever device you use.
