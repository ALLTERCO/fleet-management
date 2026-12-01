export {DashboardResourceResolver} from '../../../services/authz/resources/DashboardResourceResolver';
export {createDefaultResourceResolver} from '../../../services/authz/resources/DefaultResourceResolver';
export {DeviceResourceResolver} from '../../../services/authz/resources/DeviceResourceResolver';
export {GroupResourceResolver} from '../../../services/authz/resources/GroupResourceResolver';
export {LocationResourceResolver} from '../../../services/authz/resources/LocationResourceResolver';
export {NotificationsResourceResolver} from '../../../services/authz/resources/NotificationsResourceResolver';
export {PluginResourceResolver} from '../../../services/authz/resources/PluginResourceResolver';
export {
    type ResourceResolver,
    ResourceResolverRegistry,
    type TypedResourceResolver
} from '../../../services/authz/resources/ResourceResolver';
export {
    assertScopeRefsBelongToOrg,
    resourcesFromScope
} from '../../../services/authz/resources/ScopeResourceValidator';
export {TagResourceResolver} from '../../../services/authz/resources/TagResourceResolver';
