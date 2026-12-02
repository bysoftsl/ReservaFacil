import { Controller, Get } from '@nestjs/common';
import { Public } from './infrastructure/auth/auth.decorators';

@Controller()
export class AppController {
  @Get('health')
  @Public()
  health(): { status: 'ok' } {
    return { status: 'ok' };
  }
}
