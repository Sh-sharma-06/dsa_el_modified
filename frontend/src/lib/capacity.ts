export const loadFraction=(load:number,capacity:number)=>capacity>0?load/capacity:0;
export const fleetCapacity = (bus:{capacity?:number}, config:{capacity?:number}|null) => bus.capacity ?? config?.capacity ?? 0;
export const isNearFull=(load:number,capacity:number)=>loadFraction(load,capacity)>=0.9;
