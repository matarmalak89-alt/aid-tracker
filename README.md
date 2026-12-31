# Gaza Aid Distribution Tracking System

This is our Cloud Computing course project. Aid workers use it to record which family received which aid. The same family cannot get the same type of aid twice in one month. The system also shows the families that have not received aid yet.

**All the data is fake and only for testing. Please do not enter real personal data.**

## Run it on a laptop

Install [Node.js](https://nodejs.org) version 20 or newer, then run:

```
node src/local.js
```

Open http://localhost:3000 and sign in with one of these users (laptop version only):

- Admin: `admin` / `admin-local-1`
- Worker: `worker` / `worker-local-1`

The data is saved in `data/local.json`. Delete this file to start again.

## Run it in the cloud

We use Vercel for the website and the API, and Neon PostgreSQL for the database. Both are on the free plan.

1. Upload the code to GitHub and import it in Vercel.
2. In Vercel, open **Storage**, create a free Neon database and connect it to the project. This adds `DATABASE_URL`.
3. Open **Settings > Environment Variables** and add `ADMIN_PASSWORD` and `WORKER_PASSWORD`. Do not write the passwords in the code.
4. Redeploy the project. The table and the sample data are created on the first visit.

## Backup, usage and cost

- **Backup:** The system makes one backup every day and keeps the last 14. The admin can also create, download or restore a backup. Backups are saved in the same database, so it is better to download a copy regularly.
- **Usage:** The admin page shows the number of API requests per day. It gives a warning at 80% of our limit, which is 3,000 requests a day.
- **Cost:** We only use free plans and did not add a payment card.

## REST API

| Method | Path | User | Use |
| --- | --- | --- | --- |
| POST | `/api/login`, `/api/logout` | anyone | Sign in or sign out |
| GET | `/api/families?search=` | signed in | Show or search families |
| GET | `/api/families/{id}` | signed in | Show one family and its aid |
| POST | `/api/families` | admin | Add a family |
| PUT | `/api/families/{id}` | admin | Edit a family |
| DELETE | `/api/families/{id}` | admin | Delete a family with no aid records |
| GET | `/api/distributions?cycle=&aidType=` | signed in | Show aid records |
| POST | `/api/distributions` | signed in | Add an aid record (409 if repeated) |
| PUT | `/api/distributions/{id}` | admin | Edit quantity or notes |
| DELETE | `/api/distributions/{id}` | admin | Delete a wrong record |
| GET | `/api/summary?aidType=&cycle=` | signed in | Show families still waiting |
| GET | `/api/audit` | admin | Show who changed the data |
| GET | `/api/usage` | admin | Show daily requests |
| GET, POST | `/api/backups` | admin | Show or create backups |
| GET | `/api/backups/{id}` | admin | Download a backup |
| POST | `/api/restore/{id}` | admin | Restore a backup |
| GET | `/api/cron/backup` | Vercel Cron | Daily backup |

## Project files

- `public/`: the web pages
- `src/app.js`: API routes and rules
- `src/auth.js` and `src/validate.js`: sign in and input checks
- `src/store-postgres.js` and `src/store-memory.js`: saving data in the cloud or on the laptop
- `api/index.js` and `src/local.js`: start the system in the cloud or on the laptop
- `src/seed.js`: first users and sample data
- `test/`: tests, run with `npm install` and then `npm test`. The PostgreSQL tests also need two empty databases, set in `TEST_DATABASE_URL` and `TEST_DATABASE_URL_2`

## Limitations

- Offline records are checked for duplicates only after the phone is online again.
- All records load at once, so it is not ready for thousands of families.
- There are only two users, and their passwords cannot be changed from the website.
- Anyone who can open our Vercel account can see the first passwords.
