export const products = {
  workbench: { name: 'Workbench', mark: 'W', appId: 'com.devworkbench.workbench', asana: true, outlook: true, github: true, workspaceBackup: true, sharedCodex: true },
  study: { name: 'The Study', mark: 'S', appId: 'com.devworkbench.study', asana: false, outlook: false, github: false, workspaceBackup: false, sharedCodex: false }
} as const

export type ProductId = keyof typeof products
