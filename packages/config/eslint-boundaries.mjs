import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const web = path.join(root, 'apps/roadbook-web');

function relative(file) {
  return path.relative(root, file).split(path.sep).join('/');
}

function staticName(node) {
  if (node?.type === 'Literal') return node.value;
  if (node?.type === 'TemplateLiteral' && !node.expressions.length)
    return node.quasis[0].value.cooked;
}

function key(node) {
  return node.computed
    ? staticName(node.property ?? node.key)
    : ((node.property ?? node.key)?.name ?? node.key?.value);
}

function boundary(context) {
  const file = relative(context.filename);
  const inDomain = file.startsWith('apps/roadbook-web/domain/');
  const inUi = file.startsWith('apps/roadbook-web/components/ui/');
  const component = file.startsWith('apps/roadbook-web/components/');
  const parser = file.startsWith('packages/route-import/src/');
  const report = (node, message) => context.report({ node, message });

  function dependency(node, source) {
    const spec = staticName(source);
    if (typeof spec !== 'string') return;
    const target = spec.startsWith('@/')
      ? relative(path.resolve(web, spec.slice(2)))
      : spec.startsWith('.')
        ? relative(path.resolve(path.dirname(context.filename), spec))
        : spec;
    if (parser) {
      if (/^(?:@roadbook|packages)\/route-agent(?:\/|$)/.test(target))
        report(node, '解析包不能反向依赖 Agent，请由调用方装配执行器。');
      return;
    }
    if (inUi && /^(?:apps\/roadbook-web\/)(?:[^/]+\/)*route-plan(?:ning)?(?:\/|\.|$)/.test(target))
      report(node, '基础 UI 不能依赖路线规划，请由业务组件传入数据与回调。');
    const typeOnly =
      node.importKind === 'type' ||
      node.exportKind === 'type' ||
      node.type === 'TSImportType' ||
      (node.specifiers?.length &&
        node.specifiers.every((s) => s.importKind === 'type' || s.exportKind === 'type'));
    if (
      inDomain &&
      (/^(?:react|react-dom|next)(?:\/|$)/.test(target) ||
        /^apps\/roadbook-web\/(?:app|components|hooks|application|infrastructure)\//.test(target) ||
        (/^(?:@roadbook|packages)\/map(?:\/|$)/.test(target) &&
          !(target === '@roadbook/map/web' && typeOnly)))
    )
      report(node, '领域层只依赖领域契约，地图类型请使用 import type。');
    if (/^(?:@amap\/|@tencent\/(?:map|tmap)|tmap(?:\/|$)|qqmap(?:\/|$))/.test(target))
      report(node, '地图 SDK 仅由适配器引入。');
  }

  // 仅检查真正的全局引用，局部参数、对象属性名和注释不构成违规。
  function globalIdentifier(node) {
    if (node?.type !== 'Identifier') return;
    for (let scope = context.sourceCode.getScope(node); scope; scope = scope.upper) {
      if (scope.set.get(node.name)?.defs.length) return;
    }
    return node.name;
  }

  function access(node, owner, name) {
    if (['window', 'globalThis', 'self'].includes(owner)) {
      if (name === 'AMap' || name === 'TMap') report(node, '请通过地图领域接口访问 SDK。');
      if (component && name === 'localStorage') report(node, '组件通过仓储访问本地数据。');
    }
    if (component && owner === 'process' && name === 'env')
      report(node, '组件不能读取环境变量，请由装配层提供配置。');
  }

  return {
    ImportDeclaration: (node) => dependency(node, node.source),
    ExportNamedDeclaration: (node) => dependency(node, node.source),
    ExportAllDeclaration: (node) => dependency(node, node.source),
    ImportExpression: (node) => dependency(node, node.source),
    TSImportType: (node) => dependency(node, node.source ?? node.argument),
    TSExternalModuleReference: (node) => dependency(node, node.expression),
    CallExpression(node) {
      if (node.callee.name === 'require') dependency(node, node.arguments[0]);
    },
    MemberExpression(node) {
      if (!parser) access(node, globalIdentifier(node.object), key(node));
    },
    ObjectPattern(node) {
      if (parser) return;
      const owner = globalIdentifier(node.parent.init ?? node.parent.right);
      for (const prop of node.properties) {
        if (prop.type === 'Property') access(prop, owner, key(prop));
      }
    },
    'Program:exit'(node) {
      if (parser) return;
      const scope = context.sourceCode.getScope(node);
      for (const ref of scope.through) access(ref.identifier, 'globalThis', ref.identifier.name);
      // 浏览器预定义全局量已有绑定，不会出现在未解析引用中。
      for (const name of ['localStorage', 'AMap', 'TMap']) {
        const variable = scope.set.get(name);
        if (variable && !variable.defs.length)
          for (const ref of variable.references) access(ref.identifier, 'globalThis', name);
      }
    },
  };
}

export function boundaries(files) {
  return {
    files,
    ignores: ['**/*.{test,spec}.{ts,tsx,js,jsx,mts,mjs}'],
    plugins: { roadbook: { rules: { boundaries: { create: boundary } } } },
    rules: { 'roadbook/boundaries': 'error' },
  };
}
