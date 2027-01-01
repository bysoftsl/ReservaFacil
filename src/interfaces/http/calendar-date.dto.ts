import { applyDecorators } from '@nestjs/common';
import { IsDateString, Matches } from 'class-validator';

/** An existing calendar date written as YYYY-MM-DD, without time or zone. */
export function IsCalendarDate(): PropertyDecorator {
  return applyDecorators(IsDateString({ strict: true }), Matches(/^[1-9]\d{3}-\d{2}-\d{2}$/));
}
