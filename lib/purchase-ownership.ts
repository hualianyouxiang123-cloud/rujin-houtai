export type PurchaseOwner = {
  salespersonId: string;
  groupId: string;
};

export function purchaseOwnerData(owner: PurchaseOwner) {
  return {
    salespersonId: owner.salespersonId,
    groupId: owner.groupId,
  };
}

export function purchaseOwnerMatches(left: PurchaseOwner, right: PurchaseOwner) {
  return left.salespersonId === right.salespersonId && left.groupId === right.groupId;
}
