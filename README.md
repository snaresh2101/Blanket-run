# Blanket Run

**Keep someone warm tonight.** Donated blankets, jackets and sweaters sit in halls and libraries while shelters run short. Blanket Run shows what each pickup point has, matches every bundle to the shelter with the biggest gap, and lets volunteers claim a pickup so nobody turns up to an empty shelf.

Built for Winter Hacks (WeMakeDevs x AWS Builder Center).

## The hard part, and how it is solved
> Keeping stock accurate when two volunteers claim the same bundle, or when a shelter's needs change mid-route.

- **Two volunteers, one bundle.** All state is one JSON file in Amazon S3. Every change is an S3 *conditional write* (`If-Match` on the file's ETag). If two people save at the same instant, S3 accepts one and refuses the other. The refused request re-reads the fresh state and re-decides, so the second volunteer is told the bundle is taken. Matching a bundle to a shelter happens in the same atomic step, so two bundles can never be promised against the same gap.
- **Needs change mid-route.** After every change, a re-check compares each claimed bundle with its shelter's remaining need. If the shelter can no longer use it and a better one exists, the volunteer sees a prompt and must redirect before delivering.
- **Accurate stock.** Deliveries subtract from a shelter's need and never go below zero. Delivered totals are tracked separately.
- **Real-life guard rails.** Volunteers get a private id (nobody can act on someone else's pickup, even with the same name). Max 3 active pickups each. Claims not delivered in 4 hours return to the board. Shelter changes need a coordinator PIN. Inputs are validated on the server.

Tested with a simulated S3 (`test.mjs` logic): simultaneous claims, 12 volunteers racing for 5 bundles, mid-route need drop, redirect, wrong PIN, ownership, and the 3-pickup cap all passed.

## Architecture
Browser (AWS Amplify Hosting) → Lambda Function URL (Node.js) → Amazon S3 (`state.json`). Region: ap-south-1.

## Deploy (about 30 minutes)
1. **S3:** create a bucket (unique name, Mumbai). Keep *Block all public access* ON.
2. **Lambda:** create `blanketrun-api` (Node.js 22.x). Paste `index.mjs`, then **Deploy**. Under Configuration set timeout to 15 seconds, and add environment variables `BUCKET` (your bucket name) and `ADMIN_PIN` (a PIN of your choice for shelter coordinators).
3. **Permissions:** Configuration > Permissions > click the role > Add permissions > Create inline policy > JSON (replace `YOUR-BUCKET`):
```json
{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":["s3:GetObject","s3:PutObject"],"Resource":"arn:aws:s3:::YOUR-BUCKET/state.json"},{"Effect":"Allow","Action":"s3:ListBucket","Resource":"arn:aws:s3:::YOUR-BUCKET"}]}
```
(`ListBucket` is required so S3 answers "file not found" on first run instead of "access denied".)
4. **Function URL:** Configuration > Function URL > Create. Auth `NONE`. Enable CORS: allow origin `*`, allow method `POST`, allow header `content-type`. Open the URL in a browser; you should see JSON with six bundles.
5. **Limit abuse:** Configuration > Concurrency > reserve 10.
6. **Frontend:** in `index.html`, paste the Function URL into `API`. Zip the folder with `index.html` and upload it to Amplify (Deploy without Git).
7. **Budget alert:** AWS Budgets > Zero spend budget.

## Using it
- Volunteers: type your name, tap **I'll take this**, deliver, tap **I've delivered it**.
- Shelter coordinators: **Unlock the desk** with the PIN, then use -10 / +10 when needs change.
- Demo video: add `#demo` to the page address to show the two test buttons.

## Demo video script (under 3 minutes)
1. (0:00) The problem: donations pile up, shelters need different things.
2. (0:25) List a donation, claim a pickup, see which shelter it goes to.
3. (1:00) Unlock the desk, press **Two volunteers, one bundle**: one wins, the other is refused.
4. (1:30) Press **Shelter needs drop mid-route**: the delivery is flagged, redirect it, deliver.
5. (2:10) Show the AWS console: Amplify, Lambda, the S3 file.
6. (2:40) Close: what is next.

## Honest limitations
- No accounts yet: volunteers are identified by a private id in their browser, and coordinators share one PIN. Next: Amazon Cognito logins and SNS alerts.
- State lives in one S3 file, which is ideal for a neighbourhood-sized drive. A very large deployment would move to DynamoDB.

## Submission checklist
- Student verification on AWS Builder Center (plus profile picture and bio)
- Public repo with `index.html`, `index.mjs`, this README
- Demo video link and live link
- Submit before midnight IST, Dec 20
