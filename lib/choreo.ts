import { dancePose, idlePose, mixPose, type Pose } from "./poses";
import { hashString, music } from "./store";

/** Bailes de N muñecos: cada uno con un estilo distinto, rotando cada 16 beats */
export class Choreo {
  private seq = [0, 1, 2, 3, 4, 5];
  private styles: number[];
  private prev: number[];
  private since: number[];
  private lastSegment = -1;
  private lastTrack = "";

  constructor(private n: number) {
    this.styles = Array.from({ length: n }, (_, i) => i % 6);
    this.prev = [...this.styles];
    this.since = this.styles.map(() => -10);
  }

  poses(t: number, b: number, e: number, playing: number): Pose[] {
    if (music.trackId !== this.lastTrack) {
      this.lastTrack = music.trackId;
      const h = hashString(music.trackId || "none");
      this.seq = [0, 1, 2, 3, 4, 5].sort((x, y) => ((h >> (x * 3)) & 7) - ((h >> (y * 3)) & 7) || x - y);
      this.lastSegment = -1;
    }
    const segment = Math.floor(b / 16);
    if (segment !== this.lastSegment) {
      this.lastSegment = segment;
      for (let i = 0; i < this.n; i++) {
        const next = this.seq[(((segment + i) % 6) + 6) % 6];
        if (next !== this.styles[i]) {
          this.prev[i] = this.styles[i];
          this.styles[i] = next;
          this.since[i] = t + i * 0.15;
        }
      }
    }
    return this.styles.map((st, i) => {
      const blend = Math.max(0, Math.min(1, (t - this.since[i]) / 1.3));
      const sm = blend * blend * (3 - 2 * blend);
      let dance = dancePose(st, b, e);
      if (sm < 1) dance = mixPose(dancePose(this.prev[i], b, e), dance, sm);
      return mixPose(idlePose(t + i * 7.3), dance, playing);
    });
  }
}
