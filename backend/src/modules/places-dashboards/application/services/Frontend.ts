import * as child_process from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import util from 'node:util';

import {Injectable} from '@nestjs/common';
import {getLogger} from '@platform/shared/services/logging/logger';

/** What Frontend offers its takers. */
interface FrontendContract
    extends Pick<Frontend, 'rebuild' | 'getConfig' | 'setEnv'> {}

/** The parts of the frontend package.json that the frontend build reads. */
interface FrontendPackageJson {
    name?: unknown;
    error?: unknown;
}

@Injectable()
export class Frontend implements FrontendContract {
    private static readonly FRONTEND_FOLDER = path.join(
        __dirname,
        '../../../../../../frontend'
    );

    private readonly logger = getLogger('frontend-builder');

    private readonly packageJsonPath = path.join(
        Frontend.FRONTEND_FOLDER,
        'package.json'
    );

    private readonly buildEnv: Record<string, string> = {};

    private readonly exec = util.promisify(child_process.exec);

    private building = false;

    getConfig() {
        if (
            !fs.existsSync(Frontend.FRONTEND_FOLDER) ||
            !fs.existsSync(this.packageJsonPath)
        ) {
            throw new Error(
                `Cannot find frontend @ ${Frontend.FRONTEND_FOLDER}`
            );
        }

        let packageJson: FrontendPackageJson;
        try {
            packageJson = JSON.parse(
                fs.readFileSync(this.packageJsonPath, 'utf-8')
            );
        } catch {
            throw new Error(
                `Cannot parse package.json @${this.packageJsonPath}`
            );
        }

        if (
            typeof packageJson !== 'object' ||
            packageJson.name !== '@fleet-management/frontend'
        ) {
            throw new Error('Non Fleet-manager frontend');
        }

        return packageJson;
    }

    setEnv(item: string, value: string) {
        this.buildEnv[item] = value.replaceAll('-', '_');
    }

    async rebuild(): Promise<FrontendPackageJson | undefined> {
        if (this.building) {
            throw new Error('Already building frontend');
        }
        this.building = true;
        const frontendConfig = this.getConfig();
        if (frontendConfig.error) {
            this.logger.error('rebuild FE error', frontendConfig.error);
            return frontendConfig;
        }

        this.logger.mark('frontend build env', this.buildEnv);

        const cmd = 'npm i --legacy-peer-deps && npm run build';
        try {
            const {stdout, stderr} = await this.exec(cmd, {
                cwd: Frontend.FRONTEND_FOLDER,
                env: {
                    ...process.env,
                    ...this.buildEnv
                }
            });

            this.logger.mark('build stdout:', stdout);
            this.logger.mark('build stderr:', stderr);
        } catch (error) {
            this.logger.mark('failed executing cmd:[%s]', cmd, error);
        } finally {
            this.building = false;
        }

        // TODO: send event to frontend
        return undefined;
    }
}
