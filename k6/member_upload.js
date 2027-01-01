import http from "k6/http";
import { check, sleep } from "k6";
import { SharedArray } from "k6/data";

export const options = {
  thresholds: {
    http_req_duration: ["p(95)<200"],
  },
  // this configures iterations per vu, so each vu performs the iterations provided.
  scenarios: {
    test: {
      executor: "per-vu-iterations",
      vus: 10,
      iterations: 5,
      maxDuration: "40s",
    },
  },
  // By default, the iterations are shared amongst the VUs provided, so each VU will be taking up 1, 2, or n
  // number of iterations from the given iterations (instead of equally distributing the number of iterations provided).
  //   iterations: 5,
  //   vus: 10,
  //   duration: "40s",
  //   stages: [
  //     {
  //       duration: "20s",
  //       target: 10,
  //     },
  //     {
  //       duration: "40s",
  //       target: 50,
  //     },
  //     {
  //       duration: "1m20s",
  //       target: 100,
  //     },
  //   ],
};

const BASE_URL = "http://localhost:3000/v1";
const snapshotDate = JSON.parse(
  open("../data-src/members_page_1.json"),
).snapshot_date;
const members = new SharedArray("members_page_1", function () {
  return JSON.parse(open("../data-src/members_page.json")).data;
});

function pickRandomMembers(source) {
  const copy = source.slice();

  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const current = copy[i];
    copy[i] = copy[j];
    copy[j] = current;
  }

  const count = Math.floor(Math.random() * copy.length) + 1;
  return copy.slice(0, count);
}

export default function () {
  const payload = {
    snapshot_date: snapshotDate,
    data: pickRandomMembers(members),
    // data: members.slice(0, 5),
  };

  const res = http.post(
    `${BASE_URL}/bulk/members/import`,
    JSON.stringify(payload),
    {
      headers: { "Content-Type": "application/json" },
    },
  );

  check(res, {
    "status is 200 or 202": (r) => r.status === 200 || r.status === 202,
  });

  if (res.status !== 200 && res.status !== 202) {
    console.log(`Failed: status=${res.status}, body=${res.body}`);
  }

  sleep(2);
}
