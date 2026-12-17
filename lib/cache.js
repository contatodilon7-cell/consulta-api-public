// Cache TTL em memoria, rate limiter por IP e metricas de execucao.

export class TtlCache {
  constructor(maxSize = 500) {
    this.maxSize = maxSize;
    this.store = new Map();
    this.hits = 0;
    this.misses = 0;
  }

  get(key) {
    const entry = this.store.get(key);
    if (!entry) {
      this.misses += 1;
      return null;
    }
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      this.misses += 1;
      return null;
    }
    this.hits += 1;
    return entry.value;
  }

  set(key, value, ttlMs = 300_000) {
    if (this.store.has(key)) {
      this.store.delete(key);
    }
    while (this.store.size >= this.maxSize) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey === undefined) break;
      this.store.delete(oldestKey);
    }
    this.store.set(key, {
      value,
      expiresAt: Date.now() + ttlMs,
    });
  }

  stats() {
    const now = Date.now();
    for (const [key, entry] of this.store.entries()) {
      if (now > entry.expiresAt) {
        this.store.delete(key);
      }
    }
    const total = this.hits + this.misses;
    return {
      size: this.store.size,
      maxSize: this.maxSize,
      hits: this.hits,
      misses: this.misses,
      hitRate: total > 0 ? Number(((this.hits / total) * 100).toFixed(1)) : 0,
    };
  }
}

export class RateLimiter {
  constructor(limit = 60, windowMs = 60_000) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.clients = new Map();
  }

  check(ip) {
    const now = Date.now();
    const key = ip || "unknown";
    const cutoff = now - this.windowMs;
    const timestamps = (this.clients.get(key) || []).filter((ts) => ts > cutoff);

    if (timestamps.length >= this.limit) {
      const resetAt = timestamps[0] + this.windowMs;
      this.clients.set(key, timestamps);
      return {
        allowed: false,
        limit: this.limit,
        remaining: 0,
        resetAt,
      };
    }

    timestamps.push(now);
    this.clients.set(key, timestamps);

    if (this.clients.size > 2000) {
      for (const [k, list] of this.clients.entries()) {
        if (list.length === 0 || list[list.length - 1] <= cutoff) {
          this.clients.delete(k);
        }
      }
    }

    return {
      allowed: true,
      limit: this.limit,
      remaining: Math.max(0, this.limit - timestamps.length),
      resetAt: now + this.windowMs,
    };
  }
}

export class Metrics {
  constructor() {
    this.startedAt = new Date().toISOString();
    this.totalRequests = 0;
    this.errors = 0;
    this.byType = {};
    this.recent = [];
  }

  record({ tipo, query, status, durationMs, cache }) {
    this.totalRequests += 1;
    if (status >= 400) {
      this.errors += 1;
    }
    const bucket = tipo || "sistema";
    this.byType[bucket] = (this.byType[bucket] || 0) + 1;

    this.recent.unshift({
      timestamp: new Date().toISOString(),
      tipo: bucket,
      query: String(query || "").slice(0, 80),
      status,
      durationMs,
      cache: cache || "NONE",
    });
    if (this.recent.length > 20) {
      this.recent.length = 20;
    }
  }

  snapshot(cacheStats) {
    return {
      startedAt: this.startedAt,
      uptimeSec: Math.floor(process.uptime()),
      totalRequests: this.totalRequests,
      errors: this.errors,
      byType: this.byType,
      cache: cacheStats,
      recent: this.recent,
    };
  }
}
