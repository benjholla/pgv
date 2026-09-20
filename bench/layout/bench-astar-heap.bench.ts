import { bench, describe } from "vitest";

function method2(arr: {f: number}[]) {
  let minIdx = 0;
  let minF = arr[0].f;
  for (let i = 1; i < arr.length; i++) {
    if (arr[i].f < minF) {
      minF = arr[i].f;
      minIdx = i;
    }
  }
  const last = arr.length - 1;
  const temp = arr[minIdx];
  arr[minIdx] = arr[last];
  arr[last] = temp;
  return arr.pop();
}

class MinHeap {
  data: {f: number}[] = [];
  push(val: {f: number}) {
    this.data.push(val);
    let i = this.data.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.data[p].f <= val.f) break;
      this.data[i] = this.data[p];
      i = p;
    }
    this.data[i] = val;
  }
  pop() {
    if (this.data.length === 0) return undefined;
    const ret = this.data[0];
    const val = this.data.pop()!;
    if (this.data.length > 0) {
      this.data[0] = val;
      let i = 0;
      const len = this.data.length;
      while (true) {
        let left = (i << 1) + 1;
        let right = left + 1;
        let min = i;
        if (left < len && this.data[left].f < this.data[min].f) min = left;
        if (right < len && this.data[right].f < this.data[min].f) min = right;
        if (min === i) break;
        this.data[i] = this.data[min];
        i = min;
      }
      this.data[i] = val;
    }
    return ret;
  }
}

describe("astar min find with heap", () => {
  bench("scan", () => {
    const arr = Array.from({length: 100}, () => ({f: Math.random()}));
    while (arr.length > 0) {
      method2(arr);
    }
  });
  bench("heap", () => {
    const heap = new MinHeap();
    for (let i = 0; i < 100; i++) {
        heap.push({f: Math.random()});
    }
    while (heap.data.length > 0) {
      heap.pop();
    }
  });
});
