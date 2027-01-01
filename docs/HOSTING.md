# Running Panopticon on a server

The whole system runs on one small Linux server: dashboard, runner, voice, rendering and the database. Your laptop can be off.
You open it at your own web address and log in with your password. There is no sign-up, and a hosted copy starts empty.

It does not fit a serverless host such as Vercel: it works around the clock, renders for minutes, and keeps a database and
videos on disk.

## What you need
1. **A server** with Ubuntu or Debian, at least 2 processors, 8 GB memory and 80 GB disk. x86 is tested; ARM should work but has not been tried.
   More processors only make rendering faster.
2. **A web address** pointing at the server: an `A` record with the server's IP address. A subdomain of a domain you own is
   fine. It is needed for the padlock (HTTPS) and for the Google and Meta sign-ins, which do not accept a bare IP address.
3. **A Claude token.** On your own computer, run `claude setup-token`. It uses your plan, needs no API billing, and lasts a year.

## Set it up
On the server, install Docker (https://docs.docker.com/engine/install/), then open ports 80 and 443 in the provider's firewall.

Get the code. The repository is private, so the server needs read access: add a read-only deploy key in the repository
settings on GitHub.

```bash
git clone git@github.com:zenyi1/panopticon.git
```
```bash
cd panopticon/deploy
```
```bash
cp .env.example .env && chmod 600 .env
```

Fill in `.env` with an editor: the address, the Claude token and your time zone. Then build it, which takes a while the first time:

```bash
docker compose build
```

Choose your login password (at least 12 characters; use a password manager):

```bash
docker compose run --rm app npm run password
```

Start it:

```bash
docker compose up -d
```

Open your address and log in. It starts paused. Connect your accounts on the Accounts page (`docs/ACCOUNTS.md`), then press Resume.

## Day to day
Update to the newest version, from the `deploy` folder:

```bash
git pull && docker compose up -d --build
```

See what it is doing:

```bash
docker compose logs -f app
```

Forgotten password: run the password command again. That also logs out every device.

**Run only one copy.** If the server and your laptop both run with connected accounts, each would post by itself.

**Back up** the `panopticon_data` volume, which holds the database, the account connections and the videos. The simplest way is your
provider's automatic server backups.
