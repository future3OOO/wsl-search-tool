(function initFormPayload(root) {
  function formValue(formData, name) {
    const value = formData.get(name);
    return value == null ? "" : String(value);
  }

  function windowsRootForScope(formData) {
    const scope = formValue(formData, "windowsScope") || "profile";
    if (scope === "all") {
      return "all";
    }
    if (scope === "drive") {
      return formValue(formData, "windowsDrive").trim();
    }
    if (scope === "custom") {
      return formValue(formData, "windowsRoot").trim();
    }
    return "";
  }

  function createSearchPayload(formData) {
    return {
      query: formValue(formData, "query"),
      source: formValue(formData, "source"),
      root: formValue(formData, "root"),
      windowsRoot: windowsRootForScope(formData),
      distro: formValue(formData, "distro"),
      mode: formValue(formData, "mode"),
      modifiedWithinDays: formValue(formData, "modifiedWithinDays"),
      maxResults: formValue(formData, "maxResults"),
    };
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { createSearchPayload, windowsRootForScope };
  }
  root.createSearchPayload = createSearchPayload;
})(typeof globalThis !== "undefined" ? globalThis : window);
