// Board timing and rules. Data comes from /api/work-orders, which Cloudflare Access protects.
window.DISPATCH_CONFIG = {
  refreshSeconds: 60,
  pageSeconds: 15,        // when a lane has more tickets than fit, it pages through them
  followUpDays: 14        // an assigned ticket open this long moves to "Follow up"
};
