/**
 * Portfolio Data Store
 * Provides unified state management between index.html and admin.html
 */
(function(window) {
  'use strict';

  const STORAGE_KEY = 'ahmedmorgan_site_data_v2';
  const AUTH_KEY = 'ahmedmorgan_admin_auth_v1';
  const DEFAULT_PIN = '123456';

  function isPlainObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  /* A saved copy in the browser wins field by field, but it can never drop or
     hide an item that the deployed data ships: anything the saved copy does not
     know about is appended in its deployed order. Arrays of plain values (roles,
     stack chips) keep the saved value as-is. */
  function mergeArray(defaults, stored, outdated) {
    const pending = {};
    let keyed = 0;
    defaults.forEach(function (d) {
      if (isPlainObject(d) && d.id) { pending[d.id] = d; keyed++; }
    });
    if (!keyed) return outdated ? defaults : stored;
    const output = [];
    stored.forEach(function (s) {
      if (isPlainObject(s) && s.id && pending[s.id]) {
        output.push(mergeValue(pending[s.id], s, outdated));
        delete pending[s.id];
      } else {
        output.push(s);
      }
    });
    Object.keys(pending).forEach(function (id) { output.push(pending[id]); });
    return output;
  }

  function mergeValue(defaults, stored, outdated) {
    if (stored === undefined) return defaults;
    if (Array.isArray(defaults) && Array.isArray(stored)) return mergeArray(defaults, stored, outdated);
    if (isPlainObject(defaults) && isPlainObject(stored)) return deepMerge(defaults, stored, outdated);
    return stored;
  }

  function deepMerge(target, source, outdated) {
    if (!source) return target;
    const output = Object.assign({}, target);
    for (const key in source) {
      if (Object.prototype.hasOwnProperty.call(source, key)) {
        output[key] = mergeValue(target ? target[key] : undefined, source[key], outdated);
      }
    }
    return output;
  }

  const PortfolioStore = {
    getData: function() {
      const defaults = this.getDefaultData();
      try {
        const stored = localStorage.getItem(STORAGE_KEY);
        if (stored) {
          const parsed = JSON.parse(stored);
          if (parsed && parsed.profile && parsed.projects) {
            const deployedVersion = (defaults && typeof defaults.dataVersion === 'number') ? defaults.dataVersion : 0;
            const storedVersion = typeof parsed.dataVersion === 'number' ? parsed.dataVersion : 0;
            return deepMerge(defaults, parsed, storedVersion < deployedVersion);
          }
        }
      } catch (err) {
        console.warn('Failed to parse stored portfolio data:', err);
      }
      return defaults;
    },

    getDefaultData: function() {
      if (window.DEFAULT_PORTFOLIO_DATA) {
        return JSON.parse(JSON.stringify(window.DEFAULT_PORTFOLIO_DATA));
      }
      return null;
    },

    saveData: function(data) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
        window.dispatchEvent(new CustomEvent('portfolioDataUpdated', { detail: data }));
        return true;
      } catch (err) {
        console.error('Failed to save data to localStorage:', err);
        return false;
      }
    },

    resetData: function() {
      try {
        localStorage.removeItem(STORAGE_KEY);
        const defaults = this.getDefaultData();
        window.dispatchEvent(new CustomEvent('portfolioDataUpdated', { detail: defaults }));
        return defaults;
      } catch (err) {
        console.error('Failed to reset portfolio data:', err);
        return null;
      }
    },

    exportJSON: function() {
      const data = this.getData();
      const jsonStr = JSON.stringify(data, null, 2);
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'site-data.json';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    },

    importJSON: function(jsonStr) {
      try {
        const parsed = JSON.parse(jsonStr);
        if (!parsed || !parsed.profile || !parsed.projects) {
          throw new Error('الملف غير صالح أو تنقصه أقسام الموقع الأساسية');
        }
        return this.saveData(parsed);
      } catch (err) {
        console.error('Invalid JSON import:', err);
        throw err;
      }
    },

    checkAuth: function() {
      return sessionStorage.getItem(AUTH_KEY) === 'authenticated';
    },

    login: function(pin) {
      const savedPin = localStorage.getItem('ahmedmorgan_admin_pin') || DEFAULT_PIN;
      if (pin === savedPin) {
        sessionStorage.setItem(AUTH_KEY, 'authenticated');
        return true;
      }
      return false;
    },

    logout: function() {
      sessionStorage.removeItem(AUTH_KEY);
    },

    changePin: function(oldPin, newPin) {
      const currentPin = localStorage.getItem('ahmedmorgan_admin_pin') || DEFAULT_PIN;
      if (oldPin !== currentPin) {
        return { success: false, message: 'كلمة المرور الحالية غير صحيحة' };
      }
      if (!newPin || newPin.length < 4) {
        return { success: false, message: 'كلمة المرور يجب أن لا تقل عن 4 رموز' };
      }
      localStorage.setItem('ahmedmorgan_admin_pin', newPin);
      return { success: true, message: 'تم تغيير كلمة المرور بنجاح' };
    }
  };

  window.PortfolioStore = PortfolioStore;
})(window);
