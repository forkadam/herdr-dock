---
name: dock-notes
description: Save something to the person's own notes or their own to-do list through the Notes page in Herdr (herdr-dock). Use it only when they ask to save to their notes or their list: "put that in my notes", "keep this in my notes", "add a to-do to my list", "add to my to-do list". Not for your own task list or memory.
---
<!-- herdr-dock: dock-notes -->

# The person's notes

The person keeps notes and a to-do list in a folder that the Notes page in Herdr shows. Add to them only through the command below, run with your shell tool. Never write files in the notes folder yourself.

## Add a note

Give `add` a short title and the Markdown body on stdin, always through a heredoc or a pipe:

```
{{NOTES}} add "Short title" <<'EOF'
What it is, why it matters, and where it came from (the task, file or conversation).
EOF
```

With no body, end the command with `</dev/null`: `{{NOTES}} add "Short title" </dev/null`. Without a heredoc, a pipe or `</dev/null`, the command waits forever for input.

In PowerShell (no heredoc, no `/dev/null`), pipe the body in with a here-string, or pipe `""` for no body. Windows PowerShell 5.1 talks to programs in ASCII unless told otherwise; the encoding line keeps accents and other scripts in the note and in the printed path:

```
$OutputEncoding = [System.Text.UTF8Encoding]::new($false); [Console]::OutputEncoding = $OutputEncoding
@'
What it is, why it matters, and where it came from.
'@ | {{NOTES}} add "Short title"
```

`$OutputEncoding = [System.Text.UTF8Encoding]::new($false); [Console]::OutputEncoding = $OutputEncoding; "" | {{NOTES}} add "Short title"`

The command prints the new file's path. Write a title of a few words and a body that stands alone: someone reading it next month, without this conversation, should understand it.

## Add a to-do

`{{NOTES}} todo "Call the dentist about the invoice"` adds one line to the to-do list, tagged as coming from an agent.

## Where things are

`{{NOTES}} where` prints the notes folder and the to-do file.

## When it fails

- **Exit 2**: Notes isn't set up. Tell the person to open the Notes page and go to Settings. Don't look for another way to save.
- **Exit 3**: the write was refused (for example by a sandbox). Ask the person to approve the command, then run it again.
- **Exit 1**: wrong usage or another failure. Read the message it printed: fix the command, or tell the person what it says.
