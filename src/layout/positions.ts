/**
 * 화면에 실제로 그려진 카드 위치(가운데 y)를 스토어에서 읽을 수 있게 하는 통로.
 * Canvas가 등록하고, 자동 정렬할 때 스토어가 읽어 형제 순서를 정한다.
 */
type Getter = () => Map<string, number>;
let getter: Getter | null = null;

export function registerPositions(g: Getter | null) {
  getter = g;
}

export function currentCenters(): Map<string, number> {
  return getter ? getter() : new Map();
}
