/**
 * SentinelGuard — Popup Script (Scaffold)
 * 
 * Phase 1 Scope:
 * - Handles simple UI toggle feedback for visual verification.
 * - Confirms popup initialization via console logging.
 * 
 * Safety & Privacy Notice:
 * - NO persistent state storage in Phase 1
 * - NO behavioral tracking or signal capture
 * - NO API requests
 */

document.addEventListener("DOMContentLoaded", () => {
  console.log("[SentinelGuard] Popup loaded.");

  const toggle = document.getElementById("protection-toggle");
  const statusValue = document.getElementById("status-value");
  const statusBadge = document.getElementById("status-badge");
  const protectionDesc = document.getElementById("protectionDesc");
  const protectionIcon = document.getElementById("protectionIcon");
  const statusDots = document.querySelectorAll(".status-indicator-dot");

  if (!toggle || !statusValue || !statusBadge) {
    return;
  }

  function updateActionUI(isEnabled) {
    if (typeof chrome === "undefined" || !chrome.action) return;
    const state = isEnabled ? "on" : "off";
    try {
      chrome.action.setIcon({
        path: {
          16: `icons/icon-${state}-16.png`,
          32: `icons/icon-${state}-32.png`,
          48: `icons/icon-${state}-48.png`,
          128: `icons/icon-${state}-128.png`
        }
      });
      if (chrome.action.setBadgeText) {
        chrome.action.setBadgeText({ text: isEnabled ? "ON" : "OFF" });
      }
      if (chrome.action.setBadgeBackgroundColor) {
        chrome.action.setBadgeBackgroundColor({
          color: isEnabled ? "#16B979" : "#94A3B8"
        });
      }
    } catch (e) {
      // Ignore
    }
  }

  function updateUI(isEnabled) {
    toggle.checked = isEnabled;
    updateActionUI(isEnabled);

    if (isEnabled) {
      statusValue.textContent = "ON";
      statusValue.classList.remove("off");
      statusBadge.textContent = "ACTIVE";
      statusBadge.classList.remove("badge-inactive");
      statusBadge.classList.add("badge-active");

      if (protectionDesc) {
        protectionDesc.textContent = "Telemetry & bot defense active";
      }
      if (protectionIcon) {
        protectionIcon.innerHTML = `
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
            <rect width="24" height="24" rx="6" fill="#E9FBF5"/>
            <path d="M12 4L6 6.8v4.5c0 3.8 2.9 6.4 6 7.2 3.1-0.8 6-3.4 6-7.2V6.8L12 4z" stroke="#16B979" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
            <path d="M10 11.5l1.5 1.5 3.5-3.5" stroke="#16B979" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>`;
      }
      statusDots.forEach(dot => dot.classList.add("active"));
      console.log("[SentinelGuard] Protection toggled to visual ON state.");
    } else {
      statusValue.textContent = "OFF";
      statusValue.classList.add("off");
      statusBadge.textContent = "PAUSED";
      statusBadge.classList.remove("badge-active");
      statusBadge.classList.add("badge-inactive");

      if (protectionDesc) {
        protectionDesc.textContent = "Protection paused (telemetry disabled)";
      }
      if (protectionIcon) {
        protectionIcon.innerHTML = `
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
            <rect width="24" height="24" rx="6" fill="#F1F5F9"/>
            <path d="M12 4L6 6.8v4.5c0 3.8 2.9 6.4 6 7.2 3.1-0.8 6-3.4 6-7.2V6.8L12 4z" stroke="#94A3B8" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
            <path d="M9 12h6" stroke="#94A3B8" stroke-width="1.6" stroke-linecap="round"/>
          </svg>`;
      }
      statusDots.forEach(dot => dot.classList.remove("active"));
      console.log("[SentinelGuard] Protection toggled to visual OFF state.");
    }
  }

  // Load persistent protection state (defaults to true if unset)
  if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
    chrome.storage.local.get(["protectionEnabled"], (result) => {
      if (chrome.runtime.lastError) {
        console.warn("[SentinelGuard] Failed to load protection state:", chrome.runtime.lastError);
        return;
      }
      const isEnabled = result && "protectionEnabled" in result ? result.protectionEnabled !== false : true;
      updateUI(isEnabled);
    });
  }

  toggle.addEventListener("change", (e) => {
    const isChecked = Boolean(e.target.checked);
    updateUI(isChecked);

    console.log("[SentinelGuard][POPUP] Toggle switched to:", isChecked);

    if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
      chrome.storage.local.set({ protectionEnabled: isChecked }, () => {
        if (chrome.runtime.lastError) {
          console.warn("[SentinelGuard] Failed to persist protection state:", chrome.runtime.lastError);
        } else {
          // Immediately verify storage persistence
          chrome.storage.local.get(["protectionEnabled"], (verified) => {
            console.log("[SentinelGuard][POPUP] Verified storage protectionEnabled:", verified ? verified.protectionEnabled : "unset");
          });
        }
      });
    }

    // Direct background service worker messaging for immediate synchronization
    if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.sendMessage) {
      try {
        chrome.runtime.sendMessage({
          type: "SET_PROTECTION_STATE",
          protectionEnabled: isChecked
        }, () => {
          if (chrome.runtime.lastError) {
            // Suppress error when service worker is spinning up
          }
        });
      } catch (err) {
        // Suppress messaging errors
      }
    }

    // Direct active-tab messaging for instantaneous zero-latency reaction
    if (typeof chrome !== "undefined" && chrome.tabs && chrome.tabs.query) {
      try {
        chrome.tabs.query({}, (tabs) => {
          if (!chrome.runtime.lastError && Array.isArray(tabs)) {
            for (const tab of tabs) {
              if (tab && tab.id) {
                chrome.tabs.sendMessage(tab.id, {
                  type: "SET_PROTECTION_STATE",
                  protectionEnabled: isChecked
                }, () => {
                  if (chrome.runtime.lastError) {
                    // Suppress error for tabs where content script is not injected
                  }
                });
              }
            }
          }
        });
      } catch (tabsErr) {
        // Suppress tabs query error
      }
    }
  });
});
