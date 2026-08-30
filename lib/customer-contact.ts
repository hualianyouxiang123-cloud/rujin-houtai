export type ContactField = "PHONE" | "WECHAT";

export type ContactHashes = {
  phoneHash: string | null;
  wechatHash: string | null;
};

export type ContactMatchRecord = {
  id: string;
  name: string;
  remarkName: string | null;
  status: "ACTIVE" | "PAUSED" | "ARCHIVED";
  archivedAt: Date | null;
  phoneHash: string | null;
  wechatHash: string | null;
  salesperson: { displayName: string };
  group: { name: string };
};

export type ContactConflictMatch = {
  id: string;
  name: string;
  salespersonName: string;
  groupName: string;
  archivedAt?: Date | null;
  matchedFields: ContactField[];
};

export type ContactConflict = {
  code: "ACTIVE_CONTACT_DUPLICATE" | "ARCHIVED_CONTACT_DUPLICATE";
  message: string;
  matches: ContactConflictMatch[];
};

export function contactLockKeys(hashes: ContactHashes) {
  return [
    hashes.phoneHash ? `customer-contact:phone:${hashes.phoneHash}` : null,
    hashes.wechatHash ? `customer-contact:wechat:${hashes.wechatHash}` : null,
  ].filter((value): value is string => Boolean(value)).sort();
}

function matchedFields(customer: ContactMatchRecord, hashes: ContactHashes) {
  const fields: ContactField[] = [];
  if (hashes.phoneHash && customer.phoneHash === hashes.phoneHash) fields.push("PHONE");
  if (hashes.wechatHash && customer.wechatHash === hashes.wechatHash) fields.push("WECHAT");
  return fields;
}

function presentMatch(customer: ContactMatchRecord, hashes: ContactHashes): ContactConflictMatch {
  return {
    id: customer.id,
    name: customer.remarkName || customer.name,
    salespersonName: customer.salesperson.displayName,
    groupName: customer.group.name,
    ...(customer.status === "ARCHIVED" ? { archivedAt: customer.archivedAt } : {}),
    matchedFields: matchedFields(customer, hashes),
  };
}

export function buildContactConflict(
  matches: ContactMatchRecord[],
  hashes: ContactHashes,
  forceDuplicateArchivedContact = false,
): ContactConflict | null {
  const activeMatches = matches.filter((customer) => customer.status !== "ARCHIVED");
  if (activeMatches.length) {
    return {
      code: "ACTIVE_CONTACT_DUPLICATE",
      message: "该手机号或微信号已对应启用客户，不能重复新增",
      matches: activeMatches.map((customer) => presentMatch(customer, hashes)),
    };
  }

  const archivedMatches = matches.filter((customer) => customer.status === "ARCHIVED");
  if (archivedMatches.length && !forceDuplicateArchivedContact) {
    return {
      code: "ARCHIVED_CONTACT_DUPLICATE",
      message: "该手机号或微信号对应的客户曾经存在，现已删除/归档；确认归属信息后可以继续新增",
      matches: archivedMatches.map((customer) => presentMatch(customer, hashes)),
    };
  }
  return null;
}
