# Chat apps

Put a bot in Telegram, so anyone in a chat with it can talk to it: add it to a group with
friends, or let someone message it directly.

## Connect Telegram

1. In Telegram, message [@BotFather](https://t.me/BotFather), send `/newbot`, and copy the
   token it gives you.
2. Open the bot's settings (**Settings → Bots**, or **Settings → Projects** on mobile) and
   choose **Chat apps → Connect** (on mobile, **Connect Telegram**). Paste the token.
3. Add the Telegram bot to a group, or message it.

The token stays on the server. Each Telegram bot account can belong to one of your bots. The
machine running the bot must stay online; there is nothing else to host.

## How it behaves

- In a group, the bot answers when someone mentions it (`@yourbot`), replies to one of its
  messages, or sends it a command. In a direct chat it answers everything. Telegram's privacy
  mode, on by default, keeps other group messages from reaching the server at all.
- Photos, stickers and files reach the bot like attachments in the app; in a group, mention the
  bot in the caption. An album arrives as one message. Telegram lets bots fetch files up to 20 MB;
  the bot is told about anything larger without seeing it.
- Each chat gets its own thread in the bot, named after the chat. People's messages show there with
  their names, and the bot's answer goes back to the chat as plain text. These threads don't
  notify you; the bot uses its main conversation to tell you something.
- Anyone in the chat can ask the bot to do anything it can do. Its turns there stay in its home
  folder whatever its permission settings: changes and commands outside the folder fail. On
  providers without their own sandbox, such requests wait for your approval in the thread.
- The bot sees only connectors you shared with chats. See
  [Share a connection with chats](./connectors.md#share-a-connection-with-chats).
- The bot's memory and files are the same in every chat. Only add it to chats you would share them
  with.

Choose **Disconnect** to take the bot off Telegram. Its chats' threads stay. Archiving the bot
keeps it connected but silent; deleting it disconnects it.
