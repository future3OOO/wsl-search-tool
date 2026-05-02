const assert = require("node:assert/strict");
const test = require("node:test");

const { createSearchPayload } = require("../public/formPayload");

function formData(values) {
  return {
    get(name) {
      return values[name] || "";
    },
  };
}

test("createSearchPayload keeps blank Windows root for current profile scope", () => {
  const payload = createSearchPayload(formData({ query: "fairway", source: "windows", windowsScope: "profile" }));

  assert.equal(payload.windowsRoot, "");
});

test("createSearchPayload maps all-drives Windows scope", () => {
  const payload = createSearchPayload(formData({ query: "fairway", source: "windows", windowsScope: "all" }));

  assert.equal(payload.windowsRoot, "all");
});

test("createSearchPayload maps selected Windows drive scope", () => {
  const payload = createSearchPayload(
    formData({ query: "fairway", source: "windows", windowsScope: "drive", windowsDrive: "D:\\" })
  );

  assert.equal(payload.windowsRoot, "D:\\");
});

test("createSearchPayload maps custom Windows root scope", () => {
  const payload = createSearchPayload(
    formData({ query: "fairway", source: "windows", windowsScope: "custom", windowsRoot: "E:\\Projects" })
  );

  assert.equal(payload.windowsRoot, "E:\\Projects");
});
