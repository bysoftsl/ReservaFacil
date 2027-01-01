import { Controller, Get } from '@nestjs/common';
import { Public } from './infrastructure/auth/auth.decorators';
import { Contract } from './interfaces/http/openapi/contract.decorator';

@Controller()
export class AppController {
  @Get('health')
  @Contract('Comprueba que el servicio responde', { 200: 'Salud' })
  @Public()
  health(): { status: 'ok' } {
    return { status: 'ok' };
  }
}
