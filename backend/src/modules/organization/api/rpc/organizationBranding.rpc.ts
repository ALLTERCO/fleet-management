import {BRANDING_DESCRIBE} from '@contracts/branding';
import {
    BrandingDeleteLogoParamsSchemaDto,
    BrandingGetDefaultParamsSchemaDto,
    BrandingGetPolicyParamsSchemaDto,
    BrandingSetFontParamsSchemaDto,
    BrandingSetIconParamsSchemaDto,
    BrandingSetLogoParamsSchemaDto,
    BrandingSetMailTemplateParamsSchemaDto,
    BrandingSetPolicyParamsSchemaDto
} from '@contracts/branding.params.dto';
import {requireOrganizationId} from '@platform/rpc/scope';
import RpcError from '@platform/rpc/types/RpcError';
import {
    NoRecord,
    RequirePermission,
    RpcController,
    RpcMethod
} from '@platform/rpc/utils/rpcCoreController.util';
import {SvgSanitizeHost} from '@platform/shared/svgSanitizeHost';
import {SVG_MAX_BYTES} from '@platform/shared/utils/svgLimits';

import {IdentityAccessZitadelFacade} from '../../../identity-access/public/facade/identityAccess.zitadel.facade';
import {BRANDING_RPC} from '../dto/organizationRpc.dto';
import {ORGANIZATION_PERMISSION} from '../permissions/organizationRpc.permission';

import type {Caller} from '@platform/rpc/Caller';
import type {DescribeOutput} from '@platform/rpc/types/describe';

/** branding.* RPC methods: check the call, hand the work to Zitadel. */
@RpcController({name: BRANDING_RPC.namespace})
export class OrganizationBrandingRpc {
    public constructor(
        private readonly svgSanitizeHost: SvgSanitizeHost,
        private readonly zitadelService: IdentityAccessZitadelFacade
    ) {}

    // An SVG logo is served to other users' browsers by the login page, so it is cleaned first.
    private async sanitizeBrandingImage(
        bytes: Buffer,
        contentType: string
    ): Promise<Buffer> {
        return contentType === 'image/svg+xml'
            ? await this.svgSanitizeHost.sanitizeSvgInWorker(
                  bytes,
                  SVG_MAX_BYTES.branding
              )
            : bytes;
    }

    @NoRecord()
    @RpcMethod(BRANDING_RPC.method.Describe)
    @RequirePermission(ORGANIZATION_PERMISSION.open)
    public describe(): DescribeOutput {
        return BRANDING_DESCRIBE;
    }

    @RpcMethod(BRANDING_RPC.method.GetPolicy, {
        params: BrandingGetPolicyParamsSchemaDto
    })
    @RequirePermission(ORGANIZATION_PERMISSION.readSettings)
    public async getPolicy(
        v: BrandingGetPolicyParamsSchemaDto,
        sender: Caller
    ) {
        const orgId = requireOrganizationId(sender, {organizationId: v.orgId});
        const policy = await this.zitadelService.getLabelPolicy(orgId);
        return policy ?? {};
    }

    @RpcMethod(BRANDING_RPC.method.GetPreview, {
        params: BrandingGetPolicyParamsSchemaDto
    })
    @RequirePermission(ORGANIZATION_PERMISSION.readSettings)
    public async getPreview(
        v: BrandingGetPolicyParamsSchemaDto,
        sender: Caller
    ) {
        const orgId = requireOrganizationId(sender, {organizationId: v.orgId});
        const policy = await this.zitadelService.getLabelPolicyPreview(orgId);
        return policy ?? {};
    }

    @RpcMethod(BRANDING_RPC.method.GetDefault, {
        params: BrandingGetDefaultParamsSchemaDto
    })
    @RequirePermission(ORGANIZATION_PERMISSION.readSettings)
    public async getDefault(_params: BrandingGetDefaultParamsSchemaDto) {
        const policy = await this.zitadelService.getLabelPolicyDefault();
        return policy ?? {};
    }

    @RpcMethod(BRANDING_RPC.method.SetPolicy, {
        params: BrandingSetPolicyParamsSchemaDto
    })
    @RequirePermission(ORGANIZATION_PERMISSION.manageSettings)
    public async setPolicy(
        v: BrandingSetPolicyParamsSchemaDto,
        sender: Caller
    ) {
        const {orgId: claimed, ...policy} = v;
        const orgId = requireOrganizationId(sender, {organizationId: claimed});
        await this.zitadelService.setLabelPolicy(orgId, policy);
        return {ok: true};
    }

    @RpcMethod(BRANDING_RPC.method.Activate, {
        params: BrandingGetPolicyParamsSchemaDto
    })
    @RequirePermission(ORGANIZATION_PERMISSION.manageSettings)
    public async activate(v: BrandingGetPolicyParamsSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender, {organizationId: v.orgId});
        await this.zitadelService.activateLabelPolicy(orgId);
        return {ok: true};
    }

    @RpcMethod(BRANDING_RPC.method.Reset, {
        params: BrandingGetPolicyParamsSchemaDto
    })
    @RequirePermission(ORGANIZATION_PERMISSION.manageSettings)
    public async reset(v: BrandingGetPolicyParamsSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender, {organizationId: v.orgId});
        await this.zitadelService.resetLabelPolicy(orgId);
        return {ok: true};
    }

    @RpcMethod(BRANDING_RPC.method.SetLogo, {
        params: BrandingSetLogoParamsSchemaDto
    })
    @RequirePermission(ORGANIZATION_PERMISSION.manageSettings)
    public async setLogo(v: BrandingSetLogoParamsSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender, {organizationId: v.orgId});
        const buf = await this.sanitizeBrandingImage(
            this.decodeBase64OrThrow(v.fileBase64, 'Branding.SetLogo'),
            v.contentType
        );
        await this.zitadelService.setLabelLogo(
            orgId,
            buf,
            v.contentType,
            v.theme
        );
        return {ok: true};
    }

    @RpcMethod(BRANDING_RPC.method.DeleteLogo, {
        params: BrandingDeleteLogoParamsSchemaDto
    })
    @RequirePermission(ORGANIZATION_PERMISSION.manageSettings)
    public async deleteLogo(
        v: BrandingDeleteLogoParamsSchemaDto,
        sender: Caller
    ) {
        const orgId = requireOrganizationId(sender, {organizationId: v.orgId});
        await this.zitadelService.deleteLabelLogo(orgId, v.theme);
        return {ok: true};
    }

    @RpcMethod(BRANDING_RPC.method.SetIcon, {
        params: BrandingSetIconParamsSchemaDto
    })
    @RequirePermission(ORGANIZATION_PERMISSION.manageSettings)
    public async setIcon(v: BrandingSetIconParamsSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender, {organizationId: v.orgId});
        const buf = await this.sanitizeBrandingImage(
            this.decodeBase64OrThrow(v.fileBase64, 'Branding.SetIcon'),
            v.contentType
        );
        await this.zitadelService.setLabelIcon(
            orgId,
            buf,
            v.contentType,
            v.theme
        );
        return {ok: true};
    }

    @RpcMethod(BRANDING_RPC.method.DeleteIcon, {
        params: BrandingDeleteLogoParamsSchemaDto
    })
    @RequirePermission(ORGANIZATION_PERMISSION.manageSettings)
    public async deleteIcon(
        v: BrandingDeleteLogoParamsSchemaDto,
        sender: Caller
    ) {
        const orgId = requireOrganizationId(sender, {organizationId: v.orgId});
        await this.zitadelService.deleteLabelIcon(orgId, v.theme);
        return {ok: true};
    }

    @RpcMethod(BRANDING_RPC.method.SetFont, {
        params: BrandingSetFontParamsSchemaDto
    })
    @RequirePermission(ORGANIZATION_PERMISSION.manageSettings)
    public async setFont(v: BrandingSetFontParamsSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender, {organizationId: v.orgId});
        const buf = this.decodeBase64OrThrow(v.fileBase64, 'Branding.SetFont');
        await this.zitadelService.setLabelFont(orgId, buf, v.contentType);
        return {ok: true};
    }

    @RpcMethod(BRANDING_RPC.method.DeleteFont, {
        params: BrandingGetPolicyParamsSchemaDto
    })
    @RequirePermission(ORGANIZATION_PERMISSION.manageSettings)
    public async deleteFont(
        v: BrandingGetPolicyParamsSchemaDto,
        sender: Caller
    ) {
        const orgId = requireOrganizationId(sender, {organizationId: v.orgId});
        await this.zitadelService.deleteLabelFont(orgId);
        return {ok: true};
    }

    @RpcMethod(BRANDING_RPC.method.GetMailTemplate, {
        params: BrandingGetPolicyParamsSchemaDto
    })
    @RequirePermission(ORGANIZATION_PERMISSION.readSettings)
    public async getMailTemplate(
        v: BrandingGetPolicyParamsSchemaDto,
        sender: Caller
    ) {
        const orgId = requireOrganizationId(sender, {organizationId: v.orgId});
        const tpl = await this.zitadelService.getCustomMailTemplate(orgId);
        return tpl ?? {template: '', isDefault: true};
    }

    @RpcMethod(BRANDING_RPC.method.SetMailTemplate, {
        params: BrandingSetMailTemplateParamsSchemaDto
    })
    @RequirePermission(ORGANIZATION_PERMISSION.manageSettings)
    public async setMailTemplate(
        v: BrandingSetMailTemplateParamsSchemaDto,
        sender: Caller
    ) {
        const orgId = requireOrganizationId(sender, {organizationId: v.orgId});
        await this.zitadelService.setCustomMailTemplate(orgId, v.html);
        return {ok: true};
    }

    @RpcMethod(BRANDING_RPC.method.ResetMailTemplate, {
        params: BrandingGetPolicyParamsSchemaDto
    })
    @RequirePermission(ORGANIZATION_PERMISSION.manageSettings)
    public async resetMailTemplate(
        v: BrandingGetPolicyParamsSchemaDto,
        sender: Caller
    ) {
        const orgId = requireOrganizationId(sender, {organizationId: v.orgId});
        await this.zitadelService.resetCustomMailTemplate(orgId);
        return {ok: true};
    }

    private decodeBase64OrThrow(b64: string, label: string): Buffer {
        let buf: Buffer;
        try {
            buf = Buffer.from(b64, 'base64');
        } catch (err) {
            throw RpcError.InvalidParams(`${label}: bad base64 (${err})`);
        }
        if (buf.length === 0) {
            throw RpcError.InvalidParams(`${label}: empty file`);
        }
        return buf;
    }
}
