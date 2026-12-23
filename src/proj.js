// 緯度経度と、中心からの距離（メートル）の変換。tools と src の両方が読む。
// x は東が正、y は北が正。

export function makeProjection(lat0, lon0) {
  const p = (lat0 * Math.PI) / 180;
  const mLat = 111132.92 - 559.82 * Math.cos(2 * p) + 1.175 * Math.cos(4 * p);
  const mLon = 111412.84 * Math.cos(p) - 93.5 * Math.cos(3 * p);
  return {
    lat0,
    lon0,
    toXY(lat, lon) {
      return [(lon - lon0) * mLon, (lat - lat0) * mLat];
    },
    toLatLon(x, y) {
      return [lat0 + y / mLat, lon0 + x / mLon];
    },
  };
}
