# Gaza Aid Distribution Tracking System

Course project prototype for Cloud Computing. Aid workers record which family received which aid. The system refuses a second record for the same family, aid type and month, and lists the families that have not received yet.

**All data is invented sample data. Do not enter real personal data.**

## Run it on a laptop

Needs only [Node.js](https://nodejs.org) 20 or newer. Nothing else has to be installed.

```
node src/local.js
```

Open http://localhost:3000. Users for the laptop version only: `admin` / `admin-local-1` and `worker` / `worker-local-1`. Records are kept in `data/local.json`; delete that file to start again.

## Run it in the cloud

| Part | Service (free plan) |
| --- | --- |
| Web page, HTTPS and REST API | Vercel Hobby |
| Database | Neon PostgreSQL, created from inside Vercel |
| Daily backup | Vercel Cron calls `/api/cron/backup` |

1. Put this folder in a GitHub repository and import it in Vercel.
2. In the Vercel project, open **Storage** and create a Neon database on the free plan. Connect it to the project. This adds `DATABASE_URL`.
3. In **Settings > Environment Variables**, add `ADMIN_PASSWORD` and `WORKER_PASSWORD`. Use new passwords, and never put them in the code.
4. Redeploy. The first visit creates the table and the sample data.

## Backup, usage and cost control

- **Backup:** a copy of families and aid records is made once a day, and the last 14 copies are kept. An admin can also make, download and restore a copy. The copies are in the same database, so download one regularly.
- **Usage:** the admin page counts API requests per day and warns at 80% of our own limit (3,000 a day). It is a warning on the page, not an email.
- **Cost:** both services run on their free plans, with no payment card added. When a free limit is reached, the service pauses instead of charging.

## REST API

| Method | Path | Who | What it does |
| --- | --- | --- | --- |
| POST | `/api/login`, `/api/logout` | anyone | Start or end a session |
| GET | `/api/families?search=` | signed in | List or search families |
| GET | `/api/families/{id}` | signed in | One family and its aid records |
| POST | `/api/families` | admin | Add a family |
| PUT | `/api/families/{id}` | admin | Change a family |
| DELETE | `/api/families/{id}` | admin | Delete a family that has no aid records |
| GET | `/api/distributions?cycle=&aidType=` | signed in | List aid records |
| POST | `/api/distributions` | signed in | Record aid; returns 409 if it is a duplicate |
| PUT | `/api/distributions/{id}` | admin | Correct quantity or notes |
| DELETE | `/api/distributions/{id}` | admin | Delete a wrong record |
| GET | `/api/summary?aidType=&cycle=` | signed in | Families that have not received |
| GET | `/api/audit` | admin | Who changed what, and when |
| GET | `/api/usage` | admin | API requests per day |
| GET, POST | `/api/backups` | admin | List backups, or make one |
| GET | `/api/backups/{id}` | admin | Download a backup |
| POST | `/api/restore/{id}` | admin | Restore a backup |
| GET | `/api/cron/backup` | Vercel Cron | Make the daily backup (one per day) |

## Code

| Path | Content |
| --- | --- |
| `public/` | The web page (HTML, CSS, JavaScript) |
| `src/app.js` | API routes and rules |
| `src/auth.js`, `src/validate.js` | Sign-in and input checks |
| `src/store-postgres.js`, `src/store-memory.js` | Data in the cloud, or on a laptop |
| `api/index.js`, `src/local.js` | Starting point in the cloud, or on a laptop |
| `src/seed.js` | Users and sample data for the first run |
| `test/` | Automatic tests: `npm install`, then `npm test`. The PostgreSQL checks run only when `TEST_DATABASE_URL` and `TEST_DATABASE_URL_2` point to two empty test databases |

## Known limits

- A record saved offline is checked for duplicates only when the phone reconnects.
- Lists load all records, which suits a prototype but not thousands of families.
- There are two fixed users, and passwords cannot be changed from the page.
- The first passwords stay in the Vercel settings, visible to anyone with access to that account.
- The code was written with help from Claude (Anthropic).
