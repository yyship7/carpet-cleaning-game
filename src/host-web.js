/* 洗地毯 — CarpetHost for ordinary web pages: browser storage and browser vibration. */
(function () {
  'use strict';
  window.CarpetHost = {
    read: function (key) { return window.localStorage.getItem(key); },
    write: function (key, text) { window.localStorage.setItem(key, text); },
    vibrate: function (ms) { if (navigator.vibrate) navigator.vibrate(ms); }
  };
})();
