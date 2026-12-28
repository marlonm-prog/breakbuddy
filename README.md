# Break Buddy

A two-person phone page that shows whether the restroom is free, with alerts through [ntfy](https://ntfy.sh).

## Set up
1. One person opens the site, taps **Set up for the two of us**, and picks their name.
2. They tap **Send link**. The other person opens that link on their phone.
3. Both open **Set up phone alerts** and follow the two steps.
4. Optional: add the page to your Home Screen. On iPhone, do it after opening your link.
   If the saved app asks you to set up again, tap **I was sent a link** and paste the link.

The link contains the room's secret. Anyone who has it can see and change the status.
If it gets out, use **Settings > Start a new private room**.

## How it works
Plain HTML, CSS and JavaScript with no build step. Each tap is published as an event to a
private ntfy topic, and both phones replay those events in server order (`state.js`).
ntfy.sh keeps events for 12 hours, after which the status goes back to free.

## Develop
```
python3 -m http.server   # then open http://localhost:8000
npm test
```
`vercel.json` holds the hosting settings. There is nothing to build.
