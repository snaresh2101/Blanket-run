# Blanket Run

**Keep someone warm tonight.** Donated blankets, jackets and sweaters sit in halls and libraries while shelters run short. Blanket Run shows what is waiting at each pickup point, matches every bundle to the shelter with the biggest gap, and lets volunteers claim a pickup so nobody turns up to an empty shelf.

Built for Winter Hacks (WeMakeDevs x AWS Builder Center).

**Demo video:** https://www.youtube.com/watch?v=8hvi8BK5SVE

## The hard part, and how it is solved
> Keeping stock accurate when two volunteers claim the same bundle, or when a shelter's needs change mid-route.

- **Two volunteers, one bundle.** All state is one JSON file (`state.json`) in **Amazon S3**. Every change is an S3 *conditional write* (`If-Match` on the file's ETag). If two people save at the same instant, S3 accepts one and refuses the other. The refused request re-reads the fresh state and decides again, so the second volunteer is told the bundle is taken. Matching a bundle to a shelter happens in the same atomic step.
- **Needs change mid-route.** After every change, each claimed bundle is re-checked against its shelter's remaining need. If the shelter can no longer use it and a better one exists, the volunteer must redirect before delivering.
- **Accurate stock.** Deliveries never push a shelter's need below zero. Delivered totals are tracked separately.
- **Real-life guard rails.** Volunteers get a private id (nobody can act on someone else's pickup, even with the same name). Max 3 active pickups each. Claims not delivered in 4 hours return to the board. Shelter changes need a coordinator PIN. All input is validated on the server.

## How AWS is used
- **Amazon S3** stores all data and provides the conditional writes that keep claims safe.
- The API code (`index.mjs`) is written as an **AWS Lambda handler**. In this submission it runs through a small local Node server (`server.mjs`), because the Workshop Studio sandbox does not allow creating the IAM role a Lambda function needs. The same `index.mjs` can be pasted into Lambda behind a Function URL with no changes.

## Run it
1. Install Node.js (LTS). In this folder run: `npm install @aws-sdk/client-s3`
2. Set your AWS credentials in the terminal (never commit them).
3. Set the bucket, region and coordinator PIN (PowerShell):
```
$env:AWS_REGION="us-east-1"
$env:BUCKET="your-bucket-name"
$env:ADMIN_PIN="your-pin"
```
4. Start: `node server.mjs` (or `node server.mjs --fresh` to reset the data to the six starting bundles), then open http://localhost:3000
5. For the demo test buttons, open http://localhost:3000/#demo

## Using it
- Volunteers: type your name, press **Confirm**, tap **I'll take this**, then **I've delivered it**.
- Shelter coordinators: **Unlock the desk** with the PIN, then use -10 / +10 when needs change.

## Honest limitations
- No accounts yet: volunteers are identified by a private id in their browser, and coordinators share one PIN. Next: Amazon Cognito logins and SNS alerts.
- State lives in one S3 file, which suits a neighbourhood-sized drive. A larger deployment would move to DynamoDB.
- Tested with a simulated S3 (simultaneous claims, 12 volunteers racing for 5 bundles, mid-route need drop, redirect, wrong PIN, ownership, pickup cap) and in a real browser on desktop and phone sizes.
