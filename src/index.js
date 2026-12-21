// dsh-terraform-viewer — host half.
//
// The host owns workspace scanning, reading plan values, running Terraform and
// downloading a managed Terraform. The right-sidebar React UI talks to it over
// DSH's typert remote service.

import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { createService } from './service.js'

export const name = 'dsh-terraform-viewer'
export const inject = []

class TerraformViewerRemote extends TypertRemoteService {
  constructor(ownerCtx, service) {
    super(ownerCtx, 'terraformViewer')
    this.service = service
  }

  workspace(sessionId) {
    return this.service.workspace(sessionId)
  }

  readTf(sessionId, path) {
    return this.service.readTf(sessionId, path)
  }

  saveTf(sessionId, path, text) {
    return this.service.saveTf(sessionId, path, text)
  }

  readPlan(sessionId, path) {
    return this.service.readPlan(sessionId, path)
  }

  detail(planId, index, drift, reveals) {
    return this.service.detail(planId, index, drift, reveals)
  }

  outputs(planId, reveals) {
    return this.service.outputs(planId, reveals)
  }

  copyMarkdown(planId) {
    return this.service.copyMarkdown(planId)
  }

  copySummary(planId) {
    return this.service.copySummary(planId)
  }

  planCode(planId) {
    return this.service.planCode(planId)
  }

  formatHcl(text) {
    return this.service.formatHcl(text)
  }

  compare(planIdA, planIdB) {
    return this.service.compare(planIdA, planIdB)
  }

  blockMatches(sessionId, address) {
    return this.service.blockMatches(sessionId, address)
  }

  startPlan(sessionId, moduleDir, varFileRel) {
    return this.service.startPlan(sessionId, moduleDir, varFileRel)
  }

  planJob(jobId) {
    return this.service.planJob(jobId)
  }

  cancelPlan(jobId) {
    return this.service.cancelPlan(jobId)
  }

  closePlan(planId) {
    return this.service.closePlan(planId)
  }
}

/** Emulate the @Remote decorator without decorator syntax. */
function markRemoteMethod(prototype, method) {
  Remote(method)(prototype[method], {
    kind: 'method',
    name: method,
    static: false,
    private: false,
    access: {
      has() {
        return false
      },
      get() {
        return undefined
      },
    },
    addInitializer(fn) {
      fn.call(Object.create(prototype))
    },
  })
}

for (const method of [
  'workspace',
  'readTf',
  'saveTf',
  'readPlan',
  'detail',
  'outputs',
  'copyMarkdown',
  'copySummary',
  'planCode',
  'formatHcl',
  'compare',
  'blockMatches',
  'startPlan',
  'planJob',
  'cancelPlan',
  'closePlan',
]) {
  markRemoteMethod(TerraformViewerRemote.prototype, method)
}

export function apply(ctx, config = {}) {
  const service = createService({
    getSessions: () => {
      try {
        return ctx.get?.('sessions')
      } catch {
        return undefined
      }
    },
    fallbackCwd: process.cwd(),
    config,
  })
  ctx.effect(() => () => service.dispose(), 'terraform-viewer: service')
  new TerraformViewerRemote(ctx, service)
}
