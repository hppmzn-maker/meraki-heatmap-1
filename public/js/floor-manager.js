/* floor-manager.js — Multi-floor support */
const FloorManager = (() => {
  let floors = [];
  let activeFloorId = null;
  let floorIdCounter = 0;
  let onChangeCallback = null;

  function init(onChange) {
    onChangeCallback = onChange;
    if (!floors.length) addFloor('Floor 1');
  }

  function addFloor(name) {
    const floor = {
      id: ++floorIdCounter,
      name: name || `Floor ${floorIdCounter}`,
      imageData: null,
      aps: [],
      walls: [],
      height: 3.0,
      floorAttenuation: 15,
    };
    floors.push(floor);
    activeFloorId = floor.id;
    if (onChangeCallback) onChangeCallback();
    return floor;
  }

  function removeFloor(id) {
    if (floors.length <= 1) return;
    floors = floors.filter(f => f.id !== id);
    if (activeFloorId === id) activeFloorId = floors[0].id;
    if (onChangeCallback) onChangeCallback();
  }

  function renameFloor(id, name) {
    const f = floors.find(f => f.id === id);
    if (f) f.name = name;
    if (onChangeCallback) onChangeCallback();
  }

  function setActiveFloor(id) {
    activeFloorId = id;
    if (onChangeCallback) onChangeCallback();
  }

  function getActiveFloor() {
    return floors.find(f => f.id === activeFloorId) || floors[0];
  }

  function getFloors() { return floors; }

  function setFloors(newFloors) {
    floors = newFloors || [];
    floorIdCounter = floors.reduce((max, f) => Math.max(max, f.id || 0), 0);
    if (floors.length) activeFloorId = floors[0].id;
  }

  function getAdjacentFloorAPs(currentFloorId) {
    const idx = floors.findIndex(f => f.id === currentFloorId);
    const adjacent = [];
    if (idx > 0) {
      const below = floors[idx - 1];
      below.aps.forEach(ap => adjacent.push({ ...ap, floorAttenuation: below.floorAttenuation }));
    }
    if (idx < floors.length - 1) {
      const above = floors[idx + 1];
      above.aps.forEach(ap => adjacent.push({ ...ap, floorAttenuation: above.floorAttenuation }));
    }
    return adjacent;
  }

  return { init, addFloor, removeFloor, renameFloor, setActiveFloor, getActiveFloor, getFloors, setFloors, getAdjacentFloorAPs };
})();
